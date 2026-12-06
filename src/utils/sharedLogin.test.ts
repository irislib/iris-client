import {describe, expect, it, vi} from "vitest"
import {
  applySharedLoginFlag,
  isSharedLoginEnabled as isSharedLoginEnabledCore,
  type SharedLoginAccount,
  type SharedLoginSelection,
  type SharedLoginStorage,
} from "@iris/identity/sharedLogin"
import {maybeAutoEnableSharedLogin} from "./sharedLogin"

function makeStorage(): SharedLoginStorage {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    },
  }
}

describe("sharedLogin", () => {
  it("enables shared login by default on iris.to and groups.iris.to and stays off elsewhere", () => {
    const storage = makeStorage()
    expect(isSharedLoginEnabledCore(storage, {origin: "https://iris.to"})).toBe(true)
    expect(isSharedLoginEnabledCore(storage, {origin: "https://groups.iris.to"})).toBe(true)
    expect(isSharedLoginEnabledCore(storage, {origin: "http://localhost:5173"})).toBe(false)
    expect(isSharedLoginEnabledCore(storage, {origin: "https://iris.hashtree.cc"})).toBe(false)
    expect(isSharedLoginEnabledCore(storage, {origin: "https://example.com"})).toBe(false)

    const optOut = applySharedLoginFlag({
      href: "https://groups.iris.to/?irisLogin=0",
      storage,
      stripParam: false,
    })
    expect(optOut.enabled).toBe(false)
    expect(isSharedLoginEnabledCore(storage, {origin: "https://groups.iris.to"})).toBe(false)
  })

  it("auto-hydrates shared login when logged out and not signed_out", async () => {
    const account: SharedLoginAccount = {
      pubkey: "a".repeat(64),
      npub: "npub1example",
      name: "Alice",
      createdAt: 1,
    }
    const setState = vi.fn()
    const writeSelection = vi.fn()

    const hydrated = await maybeAutoEnableSharedLogin({
      initFlag: () => true,
      isEnabled: () => true,
      getState: () => ({publicKey: "", privateKey: "", nip07Login: false, linkedDevice: false}),
      setState,
      readSelection: () => null,
      writeSelection,
      listAccounts: async () => [account],
      storage: null,
    })

    expect(hydrated).toBe(true)
    expect(setState).toHaveBeenCalledWith({
      publicKey: account.pubkey,
      privateKey: "",
      remoteSigner: null,
      nip07Login: false,
      sharedLogin: true,
      linkedDevice: false,
    })
    expect(writeSelection).toHaveBeenCalledWith({
      kind: "shared",
      pubkey: account.pubkey,
      name: "Alice",
    })
  })

  it("never clobbers an existing logged-in publicKey or signed_out state", async () => {
    const setState = vi.fn()
    const listAccounts = vi.fn(async () => [
      {pubkey: "b".repeat(64), npub: "npub1b", createdAt: 1},
    ])

    expect(
      await maybeAutoEnableSharedLogin({
        initFlag: () => true,
        isEnabled: () => true,
        getState: () => ({publicKey: "c".repeat(64)}),
        setState,
        readSelection: () => null,
        listAccounts,
        storage: null,
      })
    ).toBe(false)

    const signedOut: SharedLoginSelection = {kind: "signed_out"}
    expect(
      await maybeAutoEnableSharedLogin({
        initFlag: () => true,
        isEnabled: () => true,
        getState: () => ({publicKey: ""}),
        setState,
        readSelection: () => signedOut,
        listAccounts,
        storage: null,
      })
    ).toBe(false)

    expect(listAccounts).not.toHaveBeenCalled()
    expect(setState).not.toHaveBeenCalled()
  })
})
