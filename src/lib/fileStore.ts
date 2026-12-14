import {DexieStore} from "@hashtree/dexie"
import {fromHex, sha256, toHex, type Store} from "@hashtree/core"
import localforage from "localforage"

export const FILE_STORE_NAME = "iris-client-blocks"
export const localBlocks = new DexieStore(FILE_STORE_NAME)
const uploadQueue = localforage.createInstance({name: "iris-client-file-outbox"})

const BASE_UPLOAD_RETRY_MS = 30_000
const MAX_UPLOAD_RETRY_MS = 15 * 60_000
const MAX_UPLOAD_RETRY_ATTEMPTS = 6

function isBrowserOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false
}

/** Verified encrypted blocks are durable and available to the peer server. */
export function createFileStore(
  remote: Store,
  peerFetch: (hash: string) => Promise<Uint8Array | null>
): Store {
  const inflight = new Map<string, Promise<Uint8Array | null>>()
  let uploading = false
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let consecutiveFailures = 0

  const disarm = () => {
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer)
      retryTimer = undefined
    }
  }

  async function flush() {
    if (uploading) return
    disarm()
    if (!isBrowserOnline()) return
    uploading = true
    let failed = false
    let attempted = false
    try {
      const pending = await uploadQueue.keys()
      if (!pending.length) {
        consecutiveFailures = 0
        return
      }
      attempted = true
      for (const hash of pending) {
        if (!isBrowserOnline()) {
          failed = true
          break
        }
        const data = await localBlocks.get(fromHex(hash))
        if (!data) {
          await uploadQueue.removeItem(hash)
          continue
        }
        try {
          if (!(await remote.put(fromHex(hash), data))) {
            failed = true
            break
          }
          await uploadQueue.removeItem(hash)
          consecutiveFailures = 0
        } catch {
          failed = true
          break
        }
      }
    } finally {
      uploading = false
      const remaining = await uploadQueue.length()
      if (!remaining) {
        disarm()
        consecutiveFailures = 0
      } else if (!failed || !attempted) {
        if (isBrowserOnline()) {
          retryTimer = setTimeout(() => {
            retryTimer = undefined
            void flush()
          }, 0)
        }
      } else if (isBrowserOnline()) {
        consecutiveFailures += 1
        if (consecutiveFailures <= MAX_UPLOAD_RETRY_ATTEMPTS) {
          const delay = Math.min(
            BASE_UPLOAD_RETRY_MS * 2 ** (consecutiveFailures - 1),
            MAX_UPLOAD_RETRY_MS
          )
          retryTimer = setTimeout(() => {
            retryTimer = undefined
            void flush()
          }, delay)
        }
      }
    }
  }
  const schedule = () => {
    consecutiveFailures = 0
    disarm()
    if (isBrowserOnline()) void flush()
  }
  const handleOnline = () => {
    consecutiveFailures = 0
    disarm()
    void uploadQueue.length().then((len) => {
      if (len > 0) void flush()
    })
  }
  const handleOffline = () => {
    disarm()
  }
  if (typeof window !== "undefined") {
    window.addEventListener("online", handleOnline)
    window.addEventListener("offline", handleOffline)
  }
  void flush()
  return {
    async put(hash, data) {
      if (toHex(await sha256(data)) !== toHex(hash))
        throw new Error("File block failed integrity check")
      await localBlocks.put(hash, data)
      await uploadQueue.setItem(toHex(hash), true)
      schedule()
      return true
    },
    async get(hash) {
      const cached = await localBlocks.get(hash)
      if (cached) return cached
      const key = toHex(hash)
      let task = inflight.get(key)
      if (!task) {
        task = (async () => {
          // Both paths have bounded I/O; a stalled peer cannot hold up an available CDN.
          const valid = async (data: Uint8Array | null) => {
            if (!data || toHex(await sha256(data)) !== key)
              throw new Error("File block unavailable")
            await localBlocks.put(hash, data)
            return data
          }
          try {
            return await Promise.any([
              peerFetch(key).then(valid),
              remote.get(hash).then(valid),
            ])
          } catch {
            return null
          }
        })().finally(() => inflight.delete(key))
        inflight.set(key, task)
      }
      return task
    },
    has: (hash) => localBlocks.has(hash),
    async delete(hash) {
      await uploadQueue.removeItem(toHex(hash))
      if (!(await uploadQueue.length())) {
        disarm()
        consecutiveFailures = 0
      }
      return localBlocks.delete(hash)
    },
  }
}
