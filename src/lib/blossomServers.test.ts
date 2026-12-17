import {EventEmitter} from "tseep"
import {beforeEach, describe, expect, it, vi} from "vitest"
import {BLOSSOM_SERVER_LIST_KIND} from "@hashtree/nostr"
import {useUserStore} from "@/stores/user"
import {
  DEFAULT_HASHTREE_BLOSSOM_SERVERS,
  followOwnBlossomServers,
  resolveHashtreeBlossomServers,
} from "./blossomServers"

describe("resolveHashtreeBlossomServers", () => {
  it("falls back to default hashtree Blossom servers when none are configured", () => {
    expect(resolveHashtreeBlossomServers({})).toEqual(DEFAULT_HASHTREE_BLOSSOM_SERVERS)
  })

  it("merges configured Blossom servers (excluding NIP-96) with defaults", () => {
    const servers = resolveHashtreeBlossomServers({
      defaultMediaserver: {url: "https://custom.blossom.example/", protocol: "blossom"},
      mediaservers: [
        {url: "https://cdn.nostrcheck.me", protocol: "nip96"},
        {url: "https://backup.blossom.example", protocol: "blossom"},
      ],
    })

    expect(servers).toEqual([
      {url: "https://custom.blossom.example", read: true, write: true},
      {url: "https://backup.blossom.example", read: true, write: true},
      {url: "https://upload.iris.to", read: true, write: true},
      {url: "https://cdn.iris.to", read: true, write: false},
    ])
  })

  it("merges own BUD-03 kind 10063 servers with defaults and promotes read-only matches", () => {
    const servers = resolveHashtreeBlossomServers({
      ownBlossomServers: ["https://cdn.iris.to", "https://user.blossom.example"],
      discoverOwnBlossomServers: true,
    })

    expect(servers).toEqual([
      {url: "https://upload.iris.to", read: true, write: true},
      {url: "https://cdn.iris.to", read: true, write: true},
      {url: "https://user.blossom.example", read: true, write: true},
    ])
  })

  it("respects opt-out of own BUD-03 discovery", () => {
    const servers = resolveHashtreeBlossomServers({
      ownBlossomServers: ["https://user.blossom.example"],
      discoverOwnBlossomServers: false,
    })

    expect(servers).toEqual(DEFAULT_HASHTREE_BLOSSOM_SERVERS)
  })

  it("respects explicit server removals across defaults and discovered servers", () => {
    const servers = resolveHashtreeBlossomServers({
      defaultMediaserver: {url: "https://custom.blossom.example", protocol: "blossom"},
      mediaservers: [{url: "https://custom.blossom.example", protocol: "blossom"}],
      ownBlossomServers: [
        "https://upload.iris.to",
        "https://removed.blossom.example",
        "https://kept.blossom.example",
      ],
      removedMediaservers: ["https://upload.iris.to/", "https://removed.blossom.example"],
    })

    expect(servers).toEqual([
      {url: "https://custom.blossom.example", read: true, write: true},
      {url: "https://cdn.iris.to", read: true, write: false},
      {url: "https://kept.blossom.example", read: true, write: true},
    ])
  })

  it("does not re-add default write server when user explicitly cleared all configured servers", () => {
    const servers = resolveHashtreeBlossomServers({
      defaultMediaserver: null,
      mediaservers: [],
      mediaserversCustomized: true,
      discoverOwnBlossomServers: false,
    })

    expect(servers).toEqual([{url: "https://cdn.iris.to", read: true, write: false}])
  })
})

describe("followOwnBlossomServers", () => {
  beforeEach(() => {
    useUserStore.getState().reset()
  })

  function createMockClient() {
    const subs: Array<{
      filter: unknown
      emitter: EventEmitter
      stop: ReturnType<typeof vi.fn>
    }> = []
    const subscribe = vi.fn((filter: unknown) => {
      const emitter = new EventEmitter()
      const stop = vi.fn()
      const handle = Object.assign(emitter, {stop})
      subs.push({filter, emitter, stop})
      return handle
    })
    return {
      client: {subscribe} as unknown as Parameters<typeof followOwnBlossomServers>[0],
      subscribe,
      subs,
    }
  }

  it("discovers sanitized kind 10063 servers, honors replaceable ordering, opt-out, and account switch", () => {
    const pubkeyA = "a".repeat(64)
    const pubkeyB = "b".repeat(64)
    const {client, subscribe, subs} = createMockClient()

    const stop = followOwnBlossomServers(client)
    try {
      expect(subscribe).not.toHaveBeenCalled()

      useUserStore.getState().setPublicKey(pubkeyA)
      expect(subscribe).toHaveBeenCalledTimes(1)
      expect(subs[0].filter).toEqual({
        kinds: [BLOSSOM_SERVER_LIST_KIND],
        authors: [pubkeyA],
      })

      // Emit a valid kind 10063 event with mixed valid and unsafe URLs.
      subs[0].emitter.emit("event", {
        id: "2".repeat(64),
        pubkey: pubkeyA,
        kind: BLOSSOM_SERVER_LIST_KIND,
        created_at: 200,
        tags: [
          ["server", "https://blossom.one.example/"],
          ["server", "http://127.0.0.1:8080"],
          ["server", "https://192.168.1.5"],
          ["server", "https://blossom.two.example"],
        ],
      })
      expect(useUserStore.getState().ownBlossomServers).toEqual([
        "https://blossom.one.example",
        "https://blossom.two.example",
      ])

      // Ignore older replaceable event and foreign pubkey event.
      subs[0].emitter.emit("event", {
        id: "1".repeat(64),
        pubkey: pubkeyA,
        kind: BLOSSOM_SERVER_LIST_KIND,
        created_at: 100,
        tags: [["server", "https://stale.example"]],
      })
      subs[0].emitter.emit("event", {
        id: "3".repeat(64),
        pubkey: pubkeyB,
        kind: BLOSSOM_SERVER_LIST_KIND,
        created_at: 300,
        tags: [["server", "https://foreign.example"]],
      })
      expect(useUserStore.getState().ownBlossomServers).toEqual([
        "https://blossom.one.example",
        "https://blossom.two.example",
      ])

      // Opt-out stops subscription and clears discovered servers.
      useUserStore.getState().setDiscoverOwnBlossomServers(false)
      expect(subs[0].stop).toHaveBeenCalledTimes(1)
      expect(useUserStore.getState().ownBlossomServers).toEqual([])

      // Re-enabling resubscribes.
      useUserStore.getState().setDiscoverOwnBlossomServers(true)
      expect(subscribe).toHaveBeenCalledTimes(2)
      subs[1].emitter.emit("event", {
        id: "4".repeat(64),
        pubkey: pubkeyA,
        kind: BLOSSOM_SERVER_LIST_KIND,
        created_at: 250,
        tags: [["server", "https://resumed.example"]],
      })
      expect(useUserStore.getState().ownBlossomServers).toEqual([
        "https://resumed.example",
      ])

      // Account switch stops previous subscription, clears servers, and subscribes for pubkeyB.
      useUserStore.getState().setPublicKey(pubkeyB)
      expect(subs[1].stop).toHaveBeenCalledTimes(1)
      expect(useUserStore.getState().ownBlossomServers).toEqual([])
      expect(subscribe).toHaveBeenCalledTimes(3)
      expect(subs[2].filter).toEqual({
        kinds: [BLOSSOM_SERVER_LIST_KIND],
        authors: [pubkeyB],
      })

      // Late event on old subscription is ignored.
      subs[1].emitter.emit("event", {
        id: "5".repeat(64),
        pubkey: pubkeyA,
        kind: BLOSSOM_SERVER_LIST_KIND,
        created_at: 500,
        tags: [["server", "https://late-a.example"]],
      })
      expect(useUserStore.getState().ownBlossomServers).toEqual([])

      // Newer empty list clears pubkeyB servers cleanly.
      subs[2].emitter.emit("event", {
        id: "6".repeat(64),
        pubkey: pubkeyB,
        kind: BLOSSOM_SERVER_LIST_KIND,
        created_at: 300,
        tags: [["server", "https://b.example"]],
      })
      expect(useUserStore.getState().ownBlossomServers).toEqual(["https://b.example"])

      subs[2].emitter.emit("event", {
        id: "7".repeat(64),
        pubkey: pubkeyB,
        kind: BLOSSOM_SERVER_LIST_KIND,
        created_at: 301,
        tags: [],
      })
      expect(useUserStore.getState().ownBlossomServers).toEqual([])
    } finally {
      stop()
    }
  })
})
