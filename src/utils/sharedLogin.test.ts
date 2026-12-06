import {describe, expect, it, vi} from "vitest"
import {generateSecretKey, getPublicKey, nip19} from "nostr-tools"
import {
  applySharedLoginFlag,
  createSharedLoginAppHelper,
  IRIS_LOGIN_ENABLED_STORAGE_KEY,
  isSharedLoginEnabled as isSharedLoginEnabledCore,
  SharedLoginUnavailableError,
  type SharedLoginAccount,
  type SharedLoginClient,
  type SharedLoginSession,
  type SharedLoginStorage,
} from "@iris/identity/sharedLogin"
import {
  clearLocalStoragePreservingSharedLogin,
  maybeAutoEnableSharedLogin,
  setSharedLoginForTests,
} from "./sharedLogin"

function makeStorage(): SharedLoginStorage & {
  map: Map<string, string>
  clear: () => void
} {
  const data = new Map<string, string>()
  return {
    map: data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    },
    clear: () => {
      data.clear()
    },
  }
}

function makeFakeClient(initial: {
  accounts?: SharedLoginAccount[]
  status?: "active" | "signed_out"
  activePubkey?: string | null
  updatedAt?: number
  unavailable?: boolean
}) {
  const accounts: SharedLoginAccount[] = [...(initial.accounts ?? [])]
  let status: "active" | "signed_out" =
    initial.status ?? (accounts.length ? "active" : "signed_out")
  let activePubkey: string | null =
    initial.activePubkey ?? (status === "active" ? (accounts.at(-1)?.pubkey ?? null) : null)
  let updatedAt = initial.updatedAt ?? 1000
  let unavailable = initial.unavailable ?? false
  const calls: string[] = []

  const failIfUnavailable = () => {
    if (unavailable) throw new SharedLoginUnavailableError("Bridge unavailable")
  }

  const buildSession = (): SharedLoginSession => ({
    status,
    activeAccount:
      status === "active"
        ? (accounts.find((a) => a.pubkey === activePubkey) ?? accounts.at(-1) ?? null)
        : null,
    accounts: [...accounts],
    updatedAt,
  })

  const client = {
    async getSession() {
      calls.push("getSession")
      failIfUnavailable()
      return buildSession()
    },
    async listAccounts() {
      calls.push("listAccounts")
      failIfUnavailable()
      return [...accounts]
    },
    async importNsec(secret: string, opts?: {name?: string}) {
      calls.push("importNsec")
      failIfUnavailable()
      const sk = secret.startsWith("nsec1")
        ? (nip19.decode(secret).data as Uint8Array)
        : Uint8Array.from({length: 32}, (_, i) => parseInt(secret.slice(i * 2, i * 2 + 2), 16))
      const pubkey = getPublicKey(sk)
      const entry: SharedLoginAccount = {
        pubkey,
        npub: nip19.npubEncode(pubkey),
        method: "nsec",
        name: opts?.name,
        createdAt: Date.now(),
      }
      accounts.push(entry)
      status = "active"
      activePubkey = pubkey
      updatedAt += 100
      return entry
    },
    async importRemoteSignerSession(
      session: {pubkey: string; connection: string; clientKey: string},
      opts?: {name?: string}
    ) {
      calls.push(`importRemoteSignerSession:${session.pubkey}`)
      failIfUnavailable()
      const entry: SharedLoginAccount = {
        pubkey: session.pubkey,
        npub: nip19.npubEncode(session.pubkey),
        method: "nip46",
        name: opts?.name,
        createdAt: Date.now(),
      }
      accounts.push(entry)
      status = "active"
      activePubkey = session.pubkey
      updatedAt += 100
      return entry
    },
    async registerExtensionAccount(input: {pubkey: string; name?: string}) {
      calls.push(`registerExtensionAccount:${input.pubkey}`)
      failIfUnavailable()
      const entry: SharedLoginAccount = {
        pubkey: input.pubkey,
        npub: nip19.npubEncode(input.pubkey),
        method: "extension",
        name: input.name,
        createdAt: Date.now(),
      }
      accounts.push(entry)
      status = "active"
      activePubkey = input.pubkey
      updatedAt += 100
      return entry
    },
    async signOut() {
      calls.push("signOut")
      failIfUnavailable()
      status = "signed_out"
      activePubkey = null
      updatedAt += 100
      return buildSession()
    },
    destroy() {
      calls.push("destroy")
    },
  } as unknown as SharedLoginClient

  return {
    client,
    calls,
    setState(next: {
      status?: "active" | "signed_out"
      activePubkey?: string | null
      updatedAt?: number
      unavailable?: boolean
    }) {
      if (next.status !== undefined) status = next.status
      if (next.activePubkey !== undefined) activePubkey = next.activePubkey
      if (next.updatedAt !== undefined) updatedAt = next.updatedAt
      if (next.unavailable !== undefined) unavailable = next.unavailable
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

  it("auto-hydrates shared login, propagates global sign-out, and re-logs in when a newer session activates", async () => {
    const pubkey = "a".repeat(64)
    const account: SharedLoginAccount = {
      pubkey,
      npub: nip19.npubEncode(pubkey),
      method: "nsec",
      name: "Alice",
      createdAt: 1,
    }
    const storage = makeStorage()
    const fake = makeFakeClient({accounts: [account], updatedAt: 1000})
    const helper = createSharedLoginAppHelper({
      defaultEnabled: true,
      storage,
      createClient: () => fake.client,
    })

    let state = {
      publicKey: "",
      privateKey: "",
      remoteSigner: null as null,
      nip07Login: false,
      sharedLogin: false,
      linkedDevice: false,
    }
    const setState = vi.fn((partial: typeof state) => {
      state = {...state, ...partial}
    })

    // 1. Fresh origin auto-hydrates active shared session
    const hydrated = await maybeAutoEnableSharedLogin({
      initFlag: () => true,
      isEnabled: () => true,
      getState: () => state,
      setState,
      resolveStartupSession: (opts) => helper.resolveStartupSession(opts),
      storage,
    })
    expect(hydrated).toBe(true)
    expect(state.publicKey).toBe(pubkey)
    expect(state.sharedLogin).toBe(true)
    expect(helper.readSelection()).toEqual({kind: "shared", pubkey, name: "Alice"})

    // 2. Global sign-out on another Iris app clears active sharedLogin state
    fake.setState({status: "signed_out", activePubkey: null, updatedAt: Date.now() + 5_000})
    const afterSignOut = await maybeAutoEnableSharedLogin({
      initFlag: () => true,
      isEnabled: () => true,
      getState: () => state,
      setState,
      resolveStartupSession: (opts) => helper.resolveStartupSession(opts),
      storage,
    })
    expect(afterSignOut).toBe(false)
    expect(state.publicKey).toBe("")
    expect(state.sharedLogin).toBe(false)
    expect(helper.readSelection()).toEqual({kind: "signed_out"})

    // 3. Re-login on another Iris app with newer timestamp activates again
    fake.setState({status: "active", activePubkey: pubkey, updatedAt: Date.now() + 10_000})
    const rehydrated = await maybeAutoEnableSharedLogin({
      initFlag: () => true,
      isEnabled: () => true,
      getState: () => state,
      setState,
      resolveStartupSession: (opts) => helper.resolveStartupSession(opts),
      storage,
    })
    expect(rehydrated).toBe(true)
    expect(state.publicKey).toBe(pubkey)
    expect(state.sharedLogin).toBe(true)
  })

  it("never clobbers an existing local logged-in publicKey or stays signed out when global session is older", async () => {
    const pubkey = "b".repeat(64)
    const storage = makeStorage()
    const fake = makeFakeClient({
      accounts: [{pubkey, npub: nip19.npubEncode(pubkey), method: "nsec", createdAt: 1}],
      updatedAt: 500,
    })
    const helper = createSharedLoginAppHelper({
      defaultEnabled: true,
      storage,
      createClient: () => fake.client,
    })
    const setState = vi.fn()
    const resolveSpy = vi.spyOn(helper, "resolveStartupSession")

    expect(
      await maybeAutoEnableSharedLogin({
        initFlag: () => true,
        isEnabled: () => true,
        getState: () => ({publicKey: "c".repeat(64), sharedLogin: false}),
        setState,
        resolveStartupSession: (opts) => helper.resolveStartupSession(opts),
        storage: null,
      })
    ).toBe(false)
    expect(resolveSpy).not.toHaveBeenCalled()

    helper.writeSelection({kind: "signed_out"}, storage, {updatedAt: 2000})
    expect(
      await maybeAutoEnableSharedLogin({
        initFlag: () => true,
        isEnabled: () => true,
        getState: () => ({publicKey: "", sharedLogin: false}),
        setState,
        resolveStartupSession: (opts) => helper.resolveStartupSession(opts),
        storage: null,
      })
    ).toBe(false)
    expect(setState).not.toHaveBeenCalled()
  })

  it("clearLocalStoragePreservingSharedLogin preserves flag and awaits global signOut", async () => {
    const storage = makeStorage()
    storage.setItem(IRIS_LOGIN_ENABLED_STORAGE_KEY, "1")
    storage.setItem("other.key", "value")
    const fake = makeFakeClient({})
    const helper = createSharedLoginAppHelper({
      defaultEnabled: true,
      storage,
      createClient: () => fake.client,
    })
    Object.defineProperty(globalThis, "localStorage", {configurable: true, value: storage})
    setSharedLoginForTests(helper)
    try {
      await clearLocalStoragePreservingSharedLogin(true)
      expect(storage.getItem("other.key")).toBeNull()
      expect(storage.getItem(IRIS_LOGIN_ENABLED_STORAGE_KEY)).toBe("1")
      expect(helper.readSelection()).toEqual({kind: "signed_out"})
      expect(fake.calls).toContain("signOut")

      // Verify importNsec / importRemoteSigner / registerExtension delegate cleanly
      const sk = generateSecretKey()
      const imported = await helper.importNsec(nip19.nsecEncode(sk))
      expect(imported?.pubkey).toBe(getPublicKey(sk))
      const remotePubkey = getPublicKey(generateSecretKey())
      const remote = await helper.importRemoteSigner({
        pubkey: remotePubkey,
        connection: `bunker://${remotePubkey}?relay=wss%3A%2F%2Frelay.example`,
        clientKey: "a".repeat(64),
      })
      expect(remote?.pubkey).toBe(remotePubkey)
      const extPubkey = getPublicKey(generateSecretKey())
      const ext = await helper.registerExtension({pubkey: extPubkey})
      expect(ext?.pubkey).toBe(extPubkey)
    } finally {
      setSharedLoginForTests(null)
    }
  })
})
