/**
 * Hashtree integration for encrypted file sharing in DMs
 *
 * Uses @hashtree/core to upload files CHK-encrypted to Blossom servers
 * and generate nhash links for sharing in chat messages.
 */

import {
  BlossomStore,
  HashTree,
  isNHash,
  nhashDecode,
  nhashEncode,
  toHex,
  type BlossomServer,
  type BlossomSigner,
  type Store,
} from "@hashtree/core"
import {getBlossomServerSignature, resolveHashtreeBlossomServers} from "./blossomServers"
import {createFileStore, hasPendingFileUploads, type ManagedFileStore} from "./fileStore"
import {getPeerRuntime} from "./peerRuntime"
import {AppEvent} from "@/lib/nostr"
import {useToastStore} from "@/stores/toast"
import {useUserStore} from "@/stores/user"
import {KIND_BLOSSOM_AUTH} from "@/utils/constants"
import {nostr} from "@/utils/nostrClient"

const UPLOAD_FAILURE_TOAST_COOLDOWN_MS = 30_000

export interface HashtreeUploadFailure {
  message: string
  serverErrors: Record<string, string>
  timestamp: number
  exhausted: boolean
}

let fileStore: ManagedFileStore | null = null
let hashTree: HashTree | null = null
let activePublicKey: string | null = null
let activeServerSignature: string | null = null
let subscribedToUserStore = false

let lastUploadFailure: HashtreeUploadFailure | null = null
const uploadFailureListeners = new Set<() => void>()
let lastFailureToastAt = 0
let exhaustedToastShown = false

function setUploadFailure(next: HashtreeUploadFailure | null) {
  if (lastUploadFailure === null && next === null) return
  lastUploadFailure = next
  for (const listener of uploadFailureListeners) {
    listener()
  }
}

export function getHashtreeUploadFailure(): HashtreeUploadFailure | null {
  return lastUploadFailure
}

export function subscribeHashtreeUploadFailure(listener: () => void): () => void {
  uploadFailureListeners.add(listener)
  return () => {
    uploadFailureListeners.delete(listener)
  }
}

export function clearHashtreeUploadFailure(): void {
  lastFailureToastAt = 0
  exhaustedToastShown = false
  setUploadFailure(null)
}

export function getHashtreeBlossomServers(): BlossomServer[] {
  return resolveHashtreeBlossomServers(useUserStore.getState())
}

export function resetHashTree(): void {
  fileStore?.dispose()
  fileStore = null
  hashTree = null
  activePublicKey = null
  activeServerSignature = null
  clearHashtreeUploadFailure()
}

function ensureUserStoreSubscription() {
  if (subscribedToUserStore || typeof useUserStore.subscribe !== "function") return
  subscribedToUserStore = true
  useUserStore.subscribe((state, prevState) => {
    if (state.publicKey !== prevState.publicKey) {
      resetHashTree()
      return
    }
    if (!state.publicKey) {
      if (hashTree) resetHashTree()
      return
    }
    const nextSignature = getBlossomServerSignature(resolveHashtreeBlossomServers(state))
    const prevSignature = getBlossomServerSignature(
      resolveHashtreeBlossomServers(prevState)
    )
    if (
      nextSignature !== prevSignature ||
      (activeServerSignature !== null && activeServerSignature !== nextSignature)
    ) {
      resetHashTree()
      const currentPubkey = state.publicKey
      void hasPendingFileUploads().then((hasPending) => {
        if (hasPending && useUserStore.getState().publicKey === currentPubkey) {
          try {
            getHashTree()
          } catch {
            // Sign-out or missing credentials can race with async check.
          }
        }
      })
    }
  })
}

function createSigner(): BlossomSigner {
  return async (event) => {
    const signer = nostr().signer
    if (!signer) {
      throw new Error("No signer available")
    }

    const authEvent = new AppEvent(nostr(), {
      kind: KIND_BLOSSOM_AUTH,
      created_at: event.created_at,
      content: event.content,
      tags: event.tags,
    })

    await authEvent.sign(signer)
    return authEvent.rawEvent()
  }
}

function getHashTree(): HashTree {
  ensureUserStoreSubscription()

  const userState = useUserStore.getState()
  if (!userState.publicKey) {
    resetHashTree()
    throw new Error("Not logged in")
  }

  const servers = resolveHashtreeBlossomServers(userState)
  const signature = getBlossomServerSignature(servers)

  if (
    hashTree &&
    (activePublicKey !== userState.publicKey || activeServerSignature !== signature)
  ) {
    resetHashTree()
  }

  if (!hashTree) {
    const ownerPubkey = userState.publicKey
    const inFlightPuts = new Set<string>()
    const successfulPutHashes = new Set<string>()
    const lastServerErrors = new Map<string, string>()

    const store = new BlossomStore({
      servers,
      signer: createSigner(),
      getTimeoutMs: 8000,
      putTimeoutMs: 15000,
      maxConcurrentWrites: 2,
      logger: (entry) => {
        if (entry.operation !== "put") return
        if (entry.success) {
          if (inFlightPuts.has(entry.hash)) {
            successfulPutHashes.add(entry.hash)
          }
          lastServerErrors.delete(entry.server)
        } else {
          const message = entry.error || "Upload failed"
          lastServerErrors.set(entry.server, message)
          console.warn(
            `[Hashtree] Blossom upload failed for ${entry.server} (${entry.hash.slice(0, 12)}): ${message}`
          )
        }
      },
    })

    // BlossomStore.put returns false when a blob already exists (HTTP 200/409 or HEAD skip)
    // as well as when it gives up after repeated failures. Track logged put successes so
    // already-present blobs are removed from the outbox instead of retried as failures.
    const remote: Store = {
      async put(hash, data) {
        const hashHex = toHex(hash)
        inFlightPuts.add(hashHex)
        successfulPutHashes.delete(hashHex)
        try {
          const uploaded = await store.put(hash, data)
          return uploaded || successfulPutHashes.has(hashHex)
        } finally {
          inFlightPuts.delete(hashHex)
          successfulPutHashes.delete(hashHex)
        }
      },
      get: (hash) => store.get(hash),
      has: (hash) => store.has(hash),
      delete: (hash) => store.delete(hash),
    }

    fileStore = createFileStore(
      remote,
      async (hash) => (await getPeerRuntime())?.provider.fetch(hash) ?? null,
      {
        onUploadSuccess: () => {
          lastServerErrors.clear()
          clearHashtreeUploadFailure()
        },
        onUploadFailure: ({error, consecutiveFailures, exhausted}) => {
          if (useUserStore.getState().publicKey !== ownerPubkey) return
          const noWriteServers = store.getWriteServers().length === 0
          const message = noWriteServers
            ? "No Blossom write servers configured"
            : error.message || "Blossom upload failed"
          const now = Date.now()
          setUploadFailure({
            message,
            serverErrors: Object.fromEntries(lastServerErrors),
            timestamp: now,
            exhausted,
          })
          console.warn(`[Hashtree] Background Blossom upload failed: ${message}`)

          const shouldToast =
            (exhausted && !exhaustedToastShown) ||
            (consecutiveFailures === 1 &&
              now - lastFailureToastAt >= UPLOAD_FAILURE_TOAST_COOLDOWN_MS)
          if (shouldToast) {
            lastFailureToastAt = now
            if (exhausted) exhaustedToastShown = true
            let toastMessage =
              "Encrypted file upload to Blossom failed. Retrying — check Media Servers settings."
            if (noWriteServers) {
              toastMessage =
                "Encrypted file upload failed: no Blossom write servers configured."
            } else if (exhausted) {
              toastMessage =
                "Encrypted file upload failed on all Blossom servers. Check Media Servers settings."
            }
            useToastStore
              .getState()
              .addToast(
                toastMessage,
                exhausted || noWriteServers ? "error" : "warning",
                8000,
                "/settings/mediaservers"
              )
          }
        },
      }
    )

    hashTree = new HashTree({store: fileStore})
    activePublicKey = ownerPubkey
    activeServerSignature = signature
  }

  return hashTree
}

export type UploadProgressCallback = (bytesUploaded: number, totalBytes: number) => void

export async function uploadFile(
  file: File,
  onProgress?: UploadProgressCallback
): Promise<{nhash: string; filename: string}> {
  const tree = getHashTree()
  const totalBytes = file.size

  const stream = tree.createStream()
  const reader = file.stream().getReader()
  let bytesRead = 0

  let done = false
  while (!done) {
    const result = await reader.read()
    done = result.done
    if (done || !result.value) break

    await stream.append(result.value)
    bytesRead += result.value.length
    onProgress?.(bytesRead, totalBytes)
  }

  const result = await stream.finalize()
  const cid = result.key ? {hash: result.hash, key: result.key} : {hash: result.hash}

  const nhash = nhashEncode(cid)

  return {nhash, filename: file.name}
}

export async function downloadFile(nhash: string): Promise<Uint8Array> {
  const tree = getHashTree()
  const cid = nhashDecode(nhash)
  const data = await tree.readFile(cid)
  if (!data) {
    throw new Error("File not found")
  }
  return data
}

const SAFE_BLOB_MEDIA_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/bmp",
  "image/avif",
  "video/mp4",
  "video/webm",
  "video/ogg",
  "video/quicktime",
  "video/x-msvideo",
  "video/x-matroska",
  "audio/mpeg",
  "audio/wav",
  "audio/ogg",
  "audio/flac",
  "audio/mp4",
  "audio/aac",
])

export function toSafeBlobMediaMimeType(mimeType?: string): string {
  const normalized = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? ""
  return SAFE_BLOB_MEDIA_MIME_TYPES.has(normalized)
    ? normalized
    : "application/octet-stream"
}

export async function getMediaUrl(nhash: string, mimeType?: string): Promise<string> {
  const data = await downloadFile(nhash)
  const buffer = new ArrayBuffer(data.length)
  new Uint8Array(buffer).set(data)
  const blob = new Blob([buffer], {type: toSafeBlobMediaMimeType(mimeType)})
  return URL.createObjectURL(blob)
}

export function formatFileLink(nhash: string, filename: string): string {
  return `${nhash}/${encodeURIComponent(filename)}`
}

export function parseFileLink(link: string): {nhash: string; filename: string} | null {
  let cleaned = link
  if (cleaned.startsWith("htree://")) {
    cleaned = cleaned.substring(8)
  } else if (cleaned.startsWith("nhash://")) {
    cleaned = cleaned.substring(8)
  }

  const match = cleaned.match(/^(nhash1[a-z0-9]+)\/(.+)$/i)
  if (match) {
    return {nhash: match[1], filename: decodeURIComponent(match[2])}
  }

  return null
}

export const FILE_LINK_REGEX = /(?:htree:\/\/)?(nhash1[a-z0-9]+)\/([^\s]+)/gi

export function isImageFile(filename: string): boolean {
  const ext = filename.split(".").pop()?.toLowerCase()
  return ["jpg", "jpeg", "png", "gif", "webp", "bmp", "avif"].includes(ext || "")
}

export function isVideoFile(filename: string): boolean {
  const ext = filename.split(".").pop()?.toLowerCase()
  return ["mp4", "webm", "mov", "avi", "mkv"].includes(ext || "")
}

export function isAudioFile(filename: string): boolean {
  const ext = filename.split(".").pop()?.toLowerCase()
  return ["mp3", "wav", "ogg", "flac", "m4a", "aac"].includes(ext || "")
}

export function getMimeType(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase()
  const mimeTypes: Record<string, string> = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    webp: "image/webp",
    avif: "image/avif",
    bmp: "image/bmp",
    mp4: "video/mp4",
    webm: "video/webm",
    mov: "video/quicktime",
    avi: "video/x-msvideo",
    mkv: "video/x-matroska",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    flac: "audio/flac",
    m4a: "audio/mp4",
    aac: "audio/aac",
    pdf: "application/pdf",
    txt: "text/plain",
    json: "application/json",
  }
  return mimeTypes[ext || ""] || "application/octet-stream"
}

export {isNHash}
