import {createDebugLogger} from "@/utils/createDebugLogger"
import {DEBUG_NAMESPACES} from "@/utils/constants"

const {log} = createDebugLogger(DEBUG_NAMESPACES.UTILS)

/**
 * Track cache effectiveness: how many events loaded from cache vs relays
 */
export const cacheStats = {
  cacheHits: 0, // Events loaded from cache before relays
  relayDuplicates: 0, // Events from relay that were already seen from cache
  relayNew: 0, // New events from relay
  seenEventIds: new Set<string>(), // Track which events we've seen

  trackCacheEvent(eventId: string) {
    this.cacheHits++
    this.seenEventIds.add(eventId)
  },

  trackRelayEvent(eventId: string) {
    if (this.seenEventIds.has(eventId)) {
      // Already had this from cache
      this.relayDuplicates++
    } else {
      // New event from relay
      this.relayNew++
      this.seenEventIds.add(eventId)
    }
  },

  reset() {
    this.cacheHits = 0
    this.relayDuplicates = 0
    this.relayNew = 0
    this.seenEventIds.clear()
  },

  log() {
    const total = this.cacheHits + this.relayNew
    if (total === 0) return

    const cacheEffectiveness = ((this.cacheHits / total) * 100).toFixed(1)
    const bandwidthSaved = (
      (this.relayDuplicates / (this.relayDuplicates + this.relayNew)) *
      100
    ).toFixed(1)

    log(
      `📊 Cache Performance:\n` +
        `  Cache served: ${this.cacheHits} events (${cacheEffectiveness}% of total)\n` +
        `  New from relays: ${this.relayNew} events\n` +
        `  Relay duplicates: ${this.relayDuplicates} events (${bandwidthSaved}% bandwidth wasted)\n` +
        `  Total unique: ${total} events`
    )
  },
}

const LOG_INTERVAL_MS = 30_000
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined
let visibilitySubscribed = false

function isDocumentVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden"
}

function stopTimer() {
  if (timer !== undefined) {
    clearInterval(timer)
    timer = undefined
  }
}

function syncTimer() {
  if (listeners.size === 0 || !isDocumentVisible()) {
    stopTimer()
    return
  }
  if (timer === undefined) {
    timer = setInterval(() => {
      cacheStats.log()
      listeners.forEach((listener) => listener())
    }, LOG_INTERVAL_MS)
  }
}

function onVisibilityChange() {
  syncTimer()
}

/**
 * Subscribe to periodic cache performance logging.
 * The 30s timer runs only while at least one subscriber is active and the document is visible.
 */
export function subscribeCacheStats(listener: () => void = () => {}): () => void {
  listeners.add(listener)
  if (!visibilitySubscribed && typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange)
    visibilitySubscribed = true
  }
  syncTimer()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      stopTimer()
      if (visibilitySubscribed && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange)
        visibilitySubscribed = false
      }
    }
  }
}
