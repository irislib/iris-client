// @vitest-environment jsdom
import "fake-indexeddb/auto"
import {afterEach, describe, expect, it, vi} from "vitest"
import {MemoryStore, sha256, toHex, type Store} from "@hashtree/core"
import {HASHTREE_ROOT_KIND, NostrEventStore} from "@hashtree/nostr"
import {finalizeEvent, generateSecretKey, getPublicKey, nip19} from "nostr-tools"
import type {NostrEvent} from "nostr-pubsub"

const peerIndexMocks = vi.hoisted(() => ({
  runtime: null as {
    provider: {
      listPeerIds: () => Promise<string[]>
      node: {on: (ev: string, fn: () => void) => () => void}
      fetch: (hashHex: string) => Promise<Uint8Array | null>
      observePeerHint: ReturnType<typeof vi.fn>
    }
    subscribeIndexRoot?: (
      author: string,
      treeName: string,
      onEvent: (event: NostrEvent, peerId?: string) => void
    ) => Promise<{close(): void}>
  } | null,
}))

vi.mock("./peerRuntime", () => ({
  getPeerRuntime: async () => peerIndexMocks.runtime,
}))

afterEach(() => {
  peerIndexMocks.runtime = null
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("cacheStats visibility-gated logging", () => {
  it("creates no unconditional timer on load and runs 30s logging only while subscribed and visible", async () => {
    vi.useFakeTimers()
    let visibilityState: DocumentVisibilityState = "visible"
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibilityState)
    const {cacheStats, subscribeCacheStats} = await import("../utils/cacheStats")
    const logSpy = vi.spyOn(cacheStats, "log").mockImplementation(() => {})

    // No subscribers -> zero timer ticks.
    vi.advanceTimersByTime(90_000)
    expect(logSpy).not.toHaveBeenCalled()

    // Active subscriber + visible tab -> logs on 30s cadence.
    const unsub = subscribeCacheStats()
    vi.advanceTimersByTime(30_000)
    expect(logSpy).toHaveBeenCalledTimes(1)

    // Hidden tab -> pauses timer completely.
    visibilityState = "hidden"
    document.dispatchEvent(new Event("visibilitychange"))
    vi.advanceTimersByTime(90_000)
    expect(logSpy).toHaveBeenCalledTimes(1)

    // Visible again -> resumes timer.
    visibilityState = "visible"
    document.dispatchEvent(new Event("visibilitychange"))
    vi.advanceTimersByTime(30_000)
    expect(logSpy).toHaveBeenCalledTimes(2)

    // Unsubscribe -> disarms timer.
    unsub()
    vi.advanceTimersByTime(90_000)
    expect(logSpy).toHaveBeenCalledTimes(2)
  })
})

describe("fileStore demand-driven upload retry", () => {
  it("backs off while online, pauses when offline, and disarms when queue is emptied", async () => {
    let online = true
    vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online)

    const scheduled: Array<{delay: number; fn: () => void; cleared: boolean}> = []
    const origSetTimeout = globalThis.setTimeout
    const origClearTimeout = globalThis.clearTimeout
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      fn: TimerHandler,
      delay?: number
    ) => {
      if (typeof delay === "number" && delay >= 30_000 && typeof fn === "function") {
        const entry = {delay, fn: fn as () => void, cleared: false}
        scheduled.push(entry)
        return entry as unknown as ReturnType<typeof setTimeout>
      }
      return origSetTimeout(fn, delay)
    }) as typeof setTimeout)
    vi.spyOn(globalThis, "clearTimeout").mockImplementation(((
      handle?: ReturnType<typeof setTimeout>
    ) => {
      const entry = scheduled.find((item) => (item as unknown) === handle)
      if (entry) {
        entry.cleared = true
        return
      }
      origClearTimeout(handle)
    }) as typeof clearTimeout)

    const {createFileStore, localBlocks} = await import("./fileStore")
    await localBlocks.clear()

    let putCalls = 0
    const remote: Store = {
      async put() {
        putCalls++
        return false
      },
      async get() {
        return null
      },
      async has() {
        return false
      },
      async delete() {
        return false
      },
    }

    const store = createFileStore(remote, async () => null)
    const data = new TextEncoder().encode("retry-backoff-block")
    const hash = await sha256(data)

    try {
      await store.put(hash, data)
      await vi.waitFor(() => expect(scheduled).toHaveLength(1))
      expect(putCalls).toBe(1)
      expect(scheduled[0].delay).toBe(30_000)

      // Trigger first retry -> backoff doubles to 60s.
      scheduled[0].fn()
      await vi.waitFor(() => expect(scheduled).toHaveLength(2))
      expect(putCalls).toBe(2)
      expect(scheduled[1].delay).toBe(60_000)

      // Going offline clears pending retry timer and prevents new timers.
      online = false
      window.dispatchEvent(new Event("offline"))
      expect(scheduled[1].cleared).toBe(true)

      // Deleting the last queued block while offline leaves queue empty when back online.
      await store.delete(hash)
      online = true
      window.dispatchEvent(new Event("online"))
      await new Promise((r) => origSetTimeout(r, 30))
      expect(putCalls).toBe(2)
      expect(scheduled).toHaveLength(2)
    } finally {
      await store.delete(hash)
      await localBlocks.clear()
    }
  })
})

describe("peerEventIndex FIPS root delivery and Blossom-free mode", () => {
  it("resolves nostr-event-index roots over FIPS pubsub with empty relays and zero Blossom fetches", async () => {
    const archiveSk = generateSecretKey()
    const archivePk = getPublicKey(archiveSk)
    const authorSk = generateSecretKey()
    const nowSec = Math.floor(Date.now() / 1000)
    const note = finalizeEvent(
      {kind: 1, created_at: nowSec, tags: [], content: "Served purely over FIPS P2P"},
      authorSk
    )

    const blocks = new MemoryStore()
    const eventStore = new NostrEventStore(blocks)
    const rootCid = await eventStore.build(null, [note])
    expect(rootCid).not.toBeNull()

    const rootEvent = finalizeEvent(
      {
        kind: HASHTREE_ROOT_KIND,
        created_at: nowSec,
        tags: [
          ["d", "nostr-event-index"],
          ["l", "hashtree"],
          ["hash", toHex(rootCid!.hash)],
          ...(rootCid!.key ? [["key", toHex(rootCid!.key)]] : []),
        ],
        content: "",
      },
      archiveSk
    )

    const peerId = `02${"aa".repeat(32)}`
    const observePeerHint = vi.fn()
    const httpCalls: string[] = []
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
      httpCalls.push(String(input))
      return new Response(null, {status: 500})
    })
    vi.stubEnv("VITE_E2E", "")
    vi.stubEnv("VITE_NOSTR_EVENT_INDEX", `${nip19.npubEncode(archivePk)}/nostr-event-index`)
    vi.stubEnv("VITE_BLOSSOM_SERVERS", "")

    peerIndexMocks.runtime = {
      provider: {
        listPeerIds: async () => [peerId],
        node: {on: () => () => {}},
        fetch: async (hashHex: string) => {
          const bytes = Uint8Array.from(hashHex.match(/../g)!, (b) => parseInt(b, 16))
          return blocks.get(bytes)
        },
        observePeerHint,
      },
      subscribeIndexRoot: async (_author, _treeName, onEvent) => {
        queueMicrotask(() => onEvent(rootEvent, peerId))
        return {close() {}}
      },
    }

    const subscribeCalls: Array<{filter: unknown; opts: unknown}> = []
    const fakeNostr = {
      explicitRelayUrls: [] as string[],
      subscribe: (filter: unknown, opts?: unknown) => {
        subscribeCalls.push({filter, opts})
        return {
          on: () => {},
          once: () => {},
          stop: () => {},
        }
      },
    }

    const {openBrowsingIndex, resolveIndexBlossomServers} = await import("./peerEventIndex")
    const {localBlocks} = await import("./fileStore")
    await localBlocks.clear()

    expect(resolveIndexBlossomServers(undefined, "")).toEqual([])
    expect(resolveIndexBlossomServers([], undefined)).toEqual([])
    expect(resolveIndexBlossomServers(undefined, undefined)).toEqual([
      {url: "https://cdn.iris.to", read: true, write: false},
    ])

    const controller = new AbortController()
    try {
      const reader = openBrowsingIndex(() => fakeNostr as never, controller.signal)
      const result = await reader.query([{ids: [note.id]}], {deadline: Date.now() + 5000})
      expect(result.events.map((e) => e.event.id)).toEqual([note.id])
      expect(observePeerHint).toHaveBeenCalledWith(peerId)
      expect(httpCalls).toEqual([])
      // Subscription must not restrict exclusively to explicitRelayUrls.
      expect(subscribeCalls).toHaveLength(1)
      expect(subscribeCalls[0].opts).toBeUndefined()
    } finally {
      controller.abort()
      await localBlocks.clear()
    }
  })
})
