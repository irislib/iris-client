import {fromHex, toHex, MemoryStore} from "@hashtree/core"
import {HASHTREE_ROOT_KINDS} from "@hashtree/nostr"
import {generateSecretKey, getPublicKey} from "nostr-tools"
import {
  createAnonymousFipsDiscovery,
  createAnonymousFipsPublisher,
  createScopedFipsSource,
  FipsNostrPubsubClient,
  FipsNostrPubsubEventSource,
  openPublicPeerFeedSource,
  type NostrEvent,
  type RuntimeSource,
} from "nostr-pubsub"
import type {BrowserHashtreeFipsProvider} from "@hashtree/fips-transport/browser"
import {useUserStore} from "@/stores/user"
import {getInjectedHtreeRelayUrl} from "@/utils/nativeHtree"

import {irisMessagingSource} from "./irisMessagingSource"
import {watchPublicPeerFeeds, latestPosts} from "./publicPeerFeeds"
import {localBlocks} from "./fileStore"
import {networkPeerId, observePeerNetwork, setPeerNetworkStatus} from "./peerNetworkStats"
const DEVICE_KEY = "iris-client:fips-device-secret"
let pending: Promise<PeerRuntime | null> | undefined
export interface PeerRuntime {
  provider: BrowserHashtreeFipsProvider
  source: RuntimeSource
  subscribeIndexRoot?: (
    author: string,
    treeName: string,
    onEvent: (event: NostrEvent, peerId?: string) => void
  ) => Promise<{close(): void}>
  close(): Promise<void>
}
const csv = (value: unknown) =>
  typeof value === "string"
    ? value
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean)
    : []
function deviceKey() {
  const saved = localStorage.getItem(DEVICE_KEY)
  if (saved && /^[0-9a-f]{64}$/.test(saved)) return fromHex(saved)
  const key = generateSecretKey()
  localStorage.setItem(DEVICE_KEY, toHex(key))
  return key
}

/** Live reception and files share a device endpoint; private sends use fresh endpoints. */
export function getPeerRuntime(): Promise<PeerRuntime | null> {
  return (pending ??= start().catch((error) => {
    pending = undefined
    setPeerNetworkStatus("unavailable")
    console.warn(
      "Peer network unavailable",
      error instanceof Error ? error.message : String(error)
    )
    return null
  }))
}
async function start(): Promise<PeerRuntime | null> {
  const {
    createBrowserHashtreeFipsProvider,
    supportsBrowserHashtreeFips,
    openBrowserAnnouncements,
  } = await import("@hashtree/fips-transport/browser")
  if (!supportsBrowserHashtreeFips()) {
    setPeerNetworkStatus("unsupported")
    return null
  }
  setPeerNetworkStatus("starting")
  const user = useUserStore.getState()
  const overrides = import.meta.env.VITE_E2E
    ? window.__IRIS_FIPS_TEST_CONFIG__
    : undefined
  const relays =
    overrides?.relays !== undefined
      ? [...overrides.relays]
      : import.meta.env.VITE_FIPS_RELAYS !== undefined
        ? csv(import.meta.env.VITE_FIPS_RELAYS)
        : getInjectedHtreeRelayUrl()
          ? [getInjectedHtreeRelayUrl()!]
          : user.relayConfigs.filter((r) => !r.disabled).map((r) => r.url)
  const configured = (overrides?.peers ?? csv(import.meta.env.VITE_FIPS_PEERS)).map(
    (peer) => peer.toLowerCase()
  )
  if (configured.some((peer) => !/^(02|03)[0-9a-f]{64}$/.test(peer)))
    throw new Error("Invalid message provider")
  const seeds = overrides?.seeds ?? csv(import.meta.env.VITE_FIPS_WEBSOCKET_SEEDS)
  const base = {
    relays,
    discoveryApp: overrides?.discoveryApp ?? "iris-client",
    providerRoutes: configured.map((peerId) => ({peerId, htl: 0})),
    ...(seeds.length ? {websocketSeedUrls: seeds} : {}),
    maxConnections: 4,
    iceGatherTimeoutMs: 2000,
    requestTimeoutMs: 2500,
  }
  const secret = deviceKey()
  const deviceAuthor = getPublicKey(secret)
  const announcements = await openBrowserAnnouncements(
    deviceAuthor,
    base.discoveryApp,
    relays,
    undefined,
    (error) => console.warn("Peer announcement discovery failed", error)
  )
  let provider: BrowserHashtreeFipsProvider
  try {
    provider = await createBrowserHashtreeFipsProvider({
      ...base,
      deviceSecretKey: secret,
      localStore: localBlocks,
      discoveryProvider: announcements.discovery,
    })
  } catch (error) {
    await announcements.close()
    throw error
  }
  let receiver: FipsNostrPubsubClient | undefined
  try {
    const lifetime = new AbortController()
    const endpointReaders = new Map<
      BrowserHashtreeFipsProvider,
      () => readonly string[]
    >()
    const createEndpoint = async () => {
      lifetime.signal.throwIfAborted()
      if (!configured.length) throw new Error("No private message provider is configured")
      const endpoint = await createBrowserHashtreeFipsProvider({
        ...base,
        deviceSecretKey: generateSecretKey(),
        localStore: new MemoryStore(),
        serveBlob: async () => null,
        forwarding: false,
        allowIncomingPeer: (peer) => configured.includes(peer.toLowerCase()),
      })
      if (lifetime.signal.aborted) {
        await endpoint.stop()
        lifetime.signal.throwIfAborted()
      }
      return {
        node: endpoint.node,
        localPeerId: endpoint.localPeerId,
        peers: () => configured,
        observeConnections: (read: () => readonly string[]) =>
          endpointReaders.set(endpoint, read),
        close: () => {
          endpointReaders.delete(endpoint)
          return endpoint.stop()
        },
      }
    }
    let publicAuthors = [deviceAuthor]
    receiver = new FipsNostrPubsubClient({
      node: provider.node,
      localPeerId: provider.localPeerId,
      peers: () => [...new Set([...configured, ...provider.listConnectedPeerIds()])],
      observeConnections: (read) => endpointReaders.set(provider, read),
      role: "receiver",
      receiverPublicAuthors: () => publicAuthors,
      limits: {maxFiltersPerSubscription: 32, maxActiveSubscriptions: 1024},
      retainedEventReader: announcements.retained,
    }).start()
    const activeReceiver = receiver
    const raw = new FipsNostrPubsubEventSource(activeReceiver)
    announcements.attach(raw)
    const publicFeed = await openPublicPeerFeedSource(raw, latestPosts)
    const stopFeeds = watchPublicPeerFeeds(publicFeed, (authors) => {
      publicAuthors = [deviceAuthor, ...authors]
    })
    const anonymousPublisher = createAnonymousFipsPublisher({
      createEndpoint,
      timeoutMs: 2500,
    })
    const source = createScopedFipsSource({
      receiver: raw,
      publisher: {
        publish: (event, origin) =>
          anonymousPublisher.publish(event, origin, {signal: lifetime.signal}),
      },
      discovery: configured.length
        ? createAnonymousFipsDiscovery({createEndpoint, timeoutMs: 2500})
        : {
            query: async () => ({events: [], complete: false}),
            subscribe: async () => ({close() {}}),
          },
    })
    const stopObserving = observePeerNetwork(provider, () => {
      const endpoints = new Map<string, boolean>()
      for (const [local, read] of endpointReaders) {
        const adjacent = new Set(local.listConnectedPeerIds().map(networkPeerId))
        for (const address of read()) {
          const id = networkPeerId(address)
          endpoints.set(id, adjacent.has(id) || endpoints.get(id) === true)
        }
      }
      return Array.from(endpoints, ([id, direct]) => ({id, direct})).sort((a, b) =>
        a.id.localeCompare(b.id)
      )
    })
    return {
      provider,
      source: irisMessagingSource(source, publicFeed),
      subscribeIndexRoot: (author, treeName, onEvent) =>
        raw.subscribe(
          [{kinds: [...HASHTREE_ROOT_KINDS], authors: [author], "#d": [treeName]}],
          (record) => {
            const peerId =
              record.source.kind === "fips-endpoint" ? record.source.id : undefined
            onEvent(record.event, peerId)
          }
        ),
      close: async () => {
        lifetime.abort()
        stopFeeds()
        publicFeed.close()
        source.close()
        stopObserving()
        try {
          try {
            await announcements.close()
          } finally {
            await activeReceiver.stop()
          }
        } finally {
          pending = undefined
          await provider.stop()
        }
      },
    }
  } catch (error) {
    await receiver?.stop().catch(() => undefined)
    await provider.stop().catch(() => undefined)
    await announcements.close()
    throw error
  }
}

declare global {
  interface Window {
    __IRIS_FIPS_TEST_CONFIG__?: {
      relays?: string[]
      seeds?: string[]
      discoveryApp?: string
      indexRef?: string
      peers?: string[]
      blossomServers?: string[]
    }
  }
}
