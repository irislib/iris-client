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

export interface FileUploadFailureDetails {
  hash: string
  error: Error
  consecutiveFailures: number
  exhausted: boolean
}

export interface FileStoreOptions {
  onUploadFailure?: (details: FileUploadFailureDetails) => void
  onUploadSuccess?: (hash: string) => void
}

export interface ManagedFileStore extends Store {
  dispose: () => void
}

export async function hasPendingFileUploads(): Promise<boolean> {
  return (await uploadQueue.length()) > 0
}

export async function clearPendingFileUploads(): Promise<void> {
  await uploadQueue.clear()
}

/** Verified encrypted blocks are durable and available to the peer server. */
export function createFileStore(
  remote: Store,
  peerFetch: (hash: string) => Promise<Uint8Array | null>,
  options?: FileStoreOptions
): ManagedFileStore {
  const inflight = new Map<string, Promise<Uint8Array | null>>()
  let disposed = false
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
    if (disposed || uploading) return
    disarm()
    if (!isBrowserOnline()) return
    uploading = true
    let failed = false
    let attempted = false
    let lastFailureHash = ""
    let lastFailureError: Error | null = null
    try {
      const pending = await uploadQueue.keys()
      if (disposed) return
      if (!pending.length) {
        consecutiveFailures = 0
        return
      }
      attempted = true
      for (const hash of pending) {
        if (disposed || !isBrowserOnline()) {
          failed = true
          break
        }
        const data = await localBlocks.get(fromHex(hash))
        if (disposed) return
        if (!data) {
          await uploadQueue.removeItem(hash)
          continue
        }
        try {
          if (!(await remote.put(fromHex(hash), data))) {
            failed = true
            lastFailureHash = hash
            lastFailureError = new Error("Blossom upload did not succeed")
            break
          }
          await uploadQueue.removeItem(hash)
          consecutiveFailures = 0
          if (!disposed) {
            options?.onUploadSuccess?.(hash)
          }
        } catch (err) {
          failed = true
          lastFailureHash = hash
          lastFailureError = err instanceof Error ? err : new Error(String(err))
          break
        }
      }
    } finally {
      uploading = false
      if (disposed) {
        disarm()
      } else {
        const remaining = await uploadQueue.length()
        if (disposed || !remaining) {
          disarm()
          if (!remaining) consecutiveFailures = 0
        } else if (!failed || !attempted) {
          if (isBrowserOnline()) {
            retryTimer = setTimeout(() => {
              retryTimer = undefined
              void flush()
            }, 0)
          }
        } else if (isBrowserOnline()) {
          consecutiveFailures += 1
          const exhausted = consecutiveFailures > MAX_UPLOAD_RETRY_ATTEMPTS
          options?.onUploadFailure?.({
            hash: lastFailureHash,
            error: lastFailureError ?? new Error("Blossom upload failed"),
            consecutiveFailures,
            exhausted,
          })
          if (!exhausted) {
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
  }
  const schedule = () => {
    if (disposed) return
    consecutiveFailures = 0
    disarm()
    if (isBrowserOnline()) void flush()
  }
  const handleOnline = () => {
    if (disposed) return
    consecutiveFailures = 0
    disarm()
    void uploadQueue.length().then((len) => {
      if (!disposed && len > 0) void flush()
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
    dispose() {
      if (disposed) return
      disposed = true
      disarm()
      if (typeof window !== "undefined") {
        window.removeEventListener("online", handleOnline)
        window.removeEventListener("offline", handleOffline)
      }
    },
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
