import type {
  BrowserHashtreeFipsProvider,
  BrowserNetworkSnapshot,
} from "@hashtree/fips-transport/browser"

export type PeerNetworkStatus = "starting" | "ready" | "unavailable" | "unsupported"
export type PeerNetworkSnapshot = BrowserNetworkSnapshot & {
  status: PeerNetworkStatus
  endpoints: {id: string; direct: boolean}[]
  rates: Record<string, {bytesSent: number; bytesReceived: number}>
  history: {timestamp: number; uploadBps: number; downloadBps: number}[]
}

let snapshot: PeerNetworkSnapshot = {
  status: "starting",
  peers: [],
  endpoints: [],
  transports: {},
  rates: {},
  history: [],
}
let provider: BrowserHashtreeFipsProvider | undefined
let readEndpoints: (() => PeerNetworkSnapshot["endpoints"]) | undefined
let lastSampleAt = 0
let timer: ReturnType<typeof setInterval> | undefined
let visibilitySubscribed = false
const listeners = new Set<() => void>()

// Older providers expose the authenticated peer's compressed dial address.
export function networkPeerId(address: string): string {
  return /^(02|03)[0-9a-f]{64}$/i.test(address) ? address.slice(2).toLowerCase() : address
}

export const getPeerNetworkSnapshot = () => snapshot

function isDocumentVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden"
}

function trafficMapEquals(
  a: Record<string, {bytesSent: number; bytesReceived: number}>,
  b: Record<string, {bytesSent: number; bytesReceived: number}>
): boolean {
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (const key of keysA) {
    const valA = a[key]
    const valB = b[key]
    if (!valB || valA.bytesSent !== valB.bytesSent || valA.bytesReceived !== valB.bytesReceived) {
      return false
    }
  }
  return true
}

function peersEqual(
  a: PeerNetworkSnapshot["peers"],
  b: PeerNetworkSnapshot["peers"]
): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].peerId !== b[i].peerId ||
      a[i].transport !== b[i].transport ||
      a[i].address !== b[i].address ||
      a[i].bytesSent !== b[i].bytesSent ||
      a[i].bytesReceived !== b[i].bytesReceived
    ) {
      return false
    }
  }
  return true
}

function endpointsEqual(
  a: PeerNetworkSnapshot["endpoints"],
  b: PeerNetworkSnapshot["endpoints"]
): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id || a[i].direct !== b[i].direct) return false
  }
  return true
}

function publish(next: PeerNetworkSnapshot) {
  snapshot = next
  listeners.forEach((listener) => listener())
}

function sample() {
  if (!provider) return
  const next = provider.getNetworkStats()
  const now = performance.now()
  const seconds = lastSampleAt ? (now - lastSampleAt) / 1000 : 0
  const rates: PeerNetworkSnapshot["rates"] = {}
  for (const [transport, totals] of Object.entries(next.transports)) {
    const previous = snapshot.transports[transport]
    rates[transport] = {
      bytesSent:
        seconds > 0 && previous
          ? Math.max(0, totals.bytesSent - previous.bytesSent) / seconds
          : 0,
      bytesReceived:
        seconds > 0 && previous
          ? Math.max(0, totals.bytesReceived - previous.bytesReceived) / seconds
          : 0,
    }
  }
  lastSampleAt = now
  const total = Object.values(rates).reduce(
    (sum, rate) => ({
      uploadBps: sum.uploadBps + rate.bytesSent,
      downloadBps: sum.downloadBps + rate.bytesReceived,
    }),
    {uploadBps: 0, downloadBps: 0}
  )
  const peers = next.peers.map((peer) => ({...peer, peerId: networkPeerId(peer.peerId)}))
  const endpoints = readEndpoints?.() ?? []
  const unchanged =
    snapshot.status === "ready" &&
    total.uploadBps === 0 &&
    total.downloadBps === 0 &&
    peersEqual(snapshot.peers, peers) &&
    endpointsEqual(snapshot.endpoints, endpoints) &&
    trafficMapEquals(snapshot.transports, next.transports) &&
    trafficMapEquals(snapshot.rates, rates)
  if (unchanged) return
  const history =
    seconds > 0
      ? [...snapshot.history, {timestamp: now, ...total}].slice(-30)
      : snapshot.history
  publish({
    ...next,
    peers,
    endpoints,
    rates,
    history,
    status: "ready",
  })
}

function stopPolling() {
  if (timer !== undefined) {
    clearInterval(timer)
    timer = undefined
  }
  lastSampleAt = 0
}

function syncPolling() {
  if (!listeners.size || !isDocumentVisible()) {
    stopPolling()
    return
  }
  if (timer === undefined) {
    sample()
    timer = setInterval(sample, 1000)
  }
}

function onVisibilityChange() {
  syncPolling()
}

export function subscribePeerNetwork(listener: () => void) {
  listeners.add(listener)
  if (!visibilitySubscribed && typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange)
    visibilitySubscribed = true
  }
  syncPolling()
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      stopPolling()
      if (visibilitySubscribed && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange)
        visibilitySubscribed = false
      }
    }
  }
}

export function setPeerNetworkStatus(status: PeerNetworkStatus) {
  if (
    snapshot.status === status &&
    snapshot.peers.length === 0 &&
    snapshot.endpoints.length === 0 &&
    Object.keys(snapshot.rates).length === 0
  ) {
    return
  }
  publish({...snapshot, status, peers: [], endpoints: [], rates: {}})
}

export function observePeerNetwork(
  next: BrowserHashtreeFipsProvider,
  endpoints: () => PeerNetworkSnapshot["endpoints"]
) {
  readEndpoints = endpoints
  provider = next
  lastSampleAt = 0
  sample()
  const onPeer = () => {
    if (isDocumentVisible()) sample()
  }
  const unsubscribe = next.node.on("peer", onPeer)
  return () => {
    unsubscribe()
    if (provider !== next) return
    provider = undefined
    readEndpoints = undefined
    lastSampleAt = 0
    setPeerNetworkStatus("unavailable")
  }
}

export function formatTraffic(bytes: number): string {
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}
