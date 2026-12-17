import {afterEach, beforeEach, expect, it, vi} from "vitest"
import {nhashDecode, sha256, toHex} from "@hashtree/core"
import {
  downloadFile,
  getHashtreeUploadFailure,
  resetHashTree,
  uploadFile,
} from "./hashtree"
import {clearPendingFileUploads, localBlocks} from "./fileStore"
import {useToastStore} from "@/stores/toast"
import {useUserStore} from "@/stores/user"

vi.mock("./peerRuntime", () => ({getPeerRuntime: async () => null}))
vi.mock("@/utils/nostrClient", async () => {
  const {SecretKeySigner} = await import("./nostr")
  const signer = SecretKeySigner.generate()
  return {nostr: () => ({signer})}
})

beforeEach(async () => {
  resetHashTree()
  await clearPendingFileUploads()
  await localBlocks.clear()
  useUserStore.getState().reset()
  useUserStore.getState().setPublicKey("a".repeat(64))
  useToastStore.setState({toasts: [], dismissedToasts: []})
})

afterEach(async () => {
  resetHashTree()
  await clearPendingFileUploads()
  await localBlocks.clear()
  vi.unstubAllGlobals()
})

it("uploads versioned ciphertext and reads the attachment back from Blossom with its share link", async () => {
  const blocks = new Map<string, Uint8Array>()
  vi.stubGlobal("fetch", async (url: string, init?: globalThis.RequestInit) => {
    if (init?.method === "PUT") {
      const bytes = new Uint8Array(await (init.body as Blob).arrayBuffer())
      const hash = toHex(await sha256(bytes))
      blocks.set(hash, bytes)
      return Response.json({sha256: hash}, {status: 201})
    }
    const hash = new URL(url).pathname.slice(1).replace(/\.bin$/, "")
    const bytes = blocks.get(hash)
    return bytes ? new Response(new Uint8Array(bytes)) : new Response(null, {status: 404})
  })

  const plaintext = new TextEncoder().encode("Encrypted attachment round trip")
  const {nhash} = await uploadFile(new File([plaintext], "attachment.txt"))
  const cid = nhashDecode(nhash)
  expect(cid.key).toHaveLength(33)
  expect(cid.key?.[0]).toBe(1)
  await vi.waitFor(() => expect(blocks.has(toHex(cid.hash))).toBe(true))
  expect(blocks.get(toHex(cid.hash))).not.toEqual(plaintext)
  await localBlocks.clear()
  expect(await downloadFile(nhash)).toEqual(plaintext)
})

it("fans out to discovered kind 10063 Blossom servers, accepts HTTP 200, and resets cleanly on server updates and account switch", async () => {
  const uploadedByOrigin = new Map<string, Set<string>>()
  vi.stubGlobal("fetch", async (url: string, init?: globalThis.RequestInit) => {
    const parsed = new URL(url)
    if (init?.method === "PUT") {
      const bytes = new Uint8Array(await (init.body as Blob).arrayBuffer())
      const hash = toHex(await sha256(bytes))
      if (!uploadedByOrigin.has(parsed.origin)) {
        uploadedByOrigin.set(parsed.origin, new Set())
      }
      uploadedByOrigin.get(parsed.origin)!.add(hash)
      // BUD-02 servers frequently return 200 OK; verify it completes without false failure.
      return Response.json({sha256: hash}, {status: 200})
    }
    return new Response(null, {status: 404})
  })

  useUserStore.getState().setOwnBlossomServers(["https://own-blossom.example"])

  const first = await uploadFile(
    new File([new TextEncoder().encode("First upload")], "one.txt")
  )
  const firstHash = toHex(nhashDecode(first.nhash).hash)
  await vi.waitFor(() => {
    expect(uploadedByOrigin.get("https://upload.iris.to")?.has(firstHash)).toBe(true)
    expect(uploadedByOrigin.get("https://own-blossom.example")?.has(firstHash)).toBe(true)
  })
  expect(getHashtreeUploadFailure()).toBeNull()

  // Update configured servers and explicitly remove upload.iris.to:
  // hashTree / BlossomStore must rebuild so subsequent uploads target only the updated server.
  useUserStore
    .getState()
    .addMediaserver({url: "https://custom-blossom.example", protocol: "blossom"})
  useUserStore.getState().removeMediaserver("https://upload.iris.to")
  useUserStore.getState().setDiscoverOwnBlossomServers(false)

  const second = await uploadFile(
    new File([new TextEncoder().encode("Second upload")], "two.txt")
  )
  const secondHash = toHex(nhashDecode(second.nhash).hash)
  await vi.waitFor(() => {
    expect(uploadedByOrigin.get("https://custom-blossom.example")?.has(secondHash)).toBe(
      true
    )
  })
  expect(uploadedByOrigin.get("https://upload.iris.to")?.has(secondHash)).toBeFalsy()
  expect(uploadedByOrigin.get("https://own-blossom.example")?.has(secondHash)).toBeFalsy()

  // Switching accounts resets the BlossomStore and clears ownBlossomServers.
  useUserStore.getState().setPublicKey("b".repeat(64))
  useUserStore.getState().setDiscoverOwnBlossomServers(true)
  useUserStore.getState().setOwnBlossomServers(["https://account-b.example"])

  const third = await uploadFile(
    new File([new TextEncoder().encode("Third upload")], "three.txt")
  )
  const thirdHash = toHex(nhashDecode(third.nhash).hash)
  await vi.waitFor(() => {
    expect(uploadedByOrigin.get("https://account-b.example")?.has(thirdHash)).toBe(true)
  })
})

it("surfaces failure visibility when all Blossom write servers fail and clears it after recovery", async () => {
  const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
  const blocks = new Map<string, Uint8Array>()
  vi.stubGlobal("fetch", async (url: string, init?: globalThis.RequestInit) => {
    const parsed = new URL(url)
    if (init?.method === "PUT") {
      if (parsed.origin === "https://upload.iris.to") {
        return new Response("Forbidden", {status: 403})
      }
      const bytes = new Uint8Array(await (init.body as Blob).arrayBuffer())
      const hash = toHex(await sha256(bytes))
      blocks.set(hash, bytes)
      return Response.json({sha256: hash}, {status: 201})
    }
    return new Response(null, {status: 404})
  })

  try {
    const {nhash} = await uploadFile(
      new File([new TextEncoder().encode("Failing then recovering")], "retry.txt")
    )
    const hashHex = toHex(nhashDecode(nhash).hash)

    await vi.waitFor(() => {
      expect(getHashtreeUploadFailure()).not.toBeNull()
    })
    expect(getHashtreeUploadFailure()?.serverErrors["https://upload.iris.to"]).toContain(
      "403"
    )
    expect(
      useToastStore
        .getState()
        .toasts.some((toast) => toast.linkTo === "/settings/mediaservers")
    ).toBe(true)

    // Discovering a working kind 10063 server resets BlossomStore and flushes the queued block.
    useUserStore.getState().setOwnBlossomServers(["https://working-blossom.example"])

    await vi.waitFor(() => {
      expect(blocks.has(hashHex)).toBe(true)
      expect(getHashtreeUploadFailure()).toBeNull()
    })
  } finally {
    warnSpy.mockRestore()
  }
})
