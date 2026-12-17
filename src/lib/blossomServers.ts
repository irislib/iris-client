import type {BlossomServer} from "@hashtree/core"
import {
  BLOSSOM_SERVER_LIST_KIND,
  isNewerReplaceableEvent,
  mergeBlossomServersWithOwnServers,
  parseAuthorBlossomServerListEvent,
  type SanitizeAuthorBlossomUrlOptions,
} from "@hashtree/nostr"
import type NostrClient from "@/lib/nostr"
import type {MediaServer} from "@/shared/upload/types"
import {useUserStore} from "@/stores/user"

export const DEFAULT_HASHTREE_BLOSSOM_SERVERS: readonly BlossomServer[] = [
  {url: "https://upload.iris.to", write: true, read: true},
  {url: "https://cdn.iris.to", write: false, read: true},
]

export interface HashtreeBlossomServerState {
  defaultMediaserver?: MediaServer | null
  mediaservers?: readonly MediaServer[]
  ownBlossomServers?: readonly string[]
  discoverOwnBlossomServers?: boolean
  mediaserversCustomized?: boolean
  removedMediaservers?: readonly string[]
  defaultServers?: readonly BlossomServer[]
}

export function normalizeConfiguredBlossomUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null
  if (parsed.username || parsed.password) return null
  if (parsed.search || parsed.hash) return null
  return parsed.href.replace(/\/+$/, "")
}

export function resolveHashtreeBlossomServers(
  state: HashtreeBlossomServerState
): BlossomServer[] {
  const defaults = state.defaultServers ?? DEFAULT_HASHTREE_BLOSSOM_SERVERS
  const removed = new Set(
    (state.removedMediaservers ?? [])
      .map((url) => normalizeConfiguredBlossomUrl(url))
      .filter((url): url is string => Boolean(url))
  )

  const base: BlossomServer[] = []
  const seen = new Set<string>()

  const addConfigured = (server?: MediaServer | null) => {
    if (!server || server.protocol !== "blossom") return
    const url = normalizeConfiguredBlossomUrl(server.url)
    if (!url || seen.has(url)) return
    seen.add(url)
    base.push({url, read: true, write: true})
  }

  addConfigured(state.defaultMediaserver)
  for (const server of state.mediaservers ?? []) {
    addConfigured(server)
  }

  const clearedAllConfigured =
    state.mediaserversCustomized === true &&
    !state.defaultMediaserver &&
    (state.mediaservers?.length ?? 0) === 0

  for (const server of defaults) {
    const url = normalizeConfiguredBlossomUrl(server.url)
    if (!url || seen.has(url) || removed.has(url)) continue
    if (server.write && clearedAllConfigured) continue
    seen.add(url)
    base.push({...server, url})
  }

  if (state.discoverOwnBlossomServers === false) {
    return base
  }

  const ownUrls = (state.ownBlossomServers ?? [])
    .map((url) => normalizeConfiguredBlossomUrl(url))
    .filter((url): url is string => url !== null && !removed.has(url))

  return mergeBlossomServersWithOwnServers(base, ownUrls)
}

export function getBlossomServerSignature(servers: readonly BlossomServer[]): string {
  return JSON.stringify(
    servers.map((server) => [
      server.url,
      server.read !== false,
      server.write === true,
      server.preferBatchReads === true,
    ])
  )
}

/**
 * Subscribe non-blockingly to the signed-in user's own BUD-03 (kind 10063)
 * Blossom server list and mirror sanitized server URLs into useUserStore.
 */
export function followOwnBlossomServers(
  client: Pick<NostrClient, "subscribe">,
  options?: SanitizeAuthorBlossomUrlOptions
): () => void {
  let sub: ReturnType<NostrClient["subscribe"]> | undefined
  let activePubkey = ""
  let latestEvent: {createdAt: number; id: string} | null = null

  const stopSub = () => {
    sub?.stop()
    sub = undefined
  }

  const sync = () => {
    const state = useUserStore.getState()
    const enabled = state.discoverOwnBlossomServers !== false
    const pubkey = enabled ? state.publicKey.trim().toLowerCase() : ""

    if (pubkey === activePubkey) return

    stopSub()
    activePubkey = pubkey
    latestEvent = null

    if (state.ownBlossomServers.length > 0) {
      useUserStore.getState().setOwnBlossomServers([])
    }

    if (!pubkey) return

    sub = client.subscribe({
      kinds: [BLOSSOM_SERVER_LIST_KIND],
      authors: [pubkey],
    })
    sub.on("event", (event) => {
      if (activePubkey !== pubkey) return
      if (useUserStore.getState().discoverOwnBlossomServers === false) return

      const candidate = {
        id: event.id,
        pubkey:
          typeof event.pubkey === "string"
            ? event.pubkey.trim().toLowerCase()
            : undefined,
        created_at: event.created_at,
        kind: event.kind,
        tags: event.tags,
      }
      if (!isNewerReplaceableEvent(candidate, latestEvent)) return

      const urls = parseAuthorBlossomServerListEvent(candidate, {
        expectedPubkey: pubkey,
        allowLoopbackHttp: options?.allowLoopbackHttp,
      })
      if (urls === null) return

      latestEvent = {
        createdAt: typeof event.created_at === "number" ? event.created_at : 0,
        id: typeof event.id === "string" ? event.id : "",
      }

      const current = useUserStore.getState().ownBlossomServers
      if (
        current.length !== urls.length ||
        current.some((url, index) => url !== urls[index])
      ) {
        useUserStore.getState().setOwnBlossomServers(urls)
      }
    })
  }

  const unsubscribeStore = useUserStore.subscribe(sync)
  sync()

  return () => {
    unsubscribeStore()
    stopSub()
    activePubkey = ""
    latestEvent = null
  }
}
