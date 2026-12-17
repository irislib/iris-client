import {
  createSharedLoginAppHelper,
  getSharedLoginBackupUrl,
  IRIS_LOGIN_ENABLED_STORAGE_KEY,
  isSharedLoginUnavailableError,
  readSharedLoginSelection,
  SHARED_LOGIN_REMOTE_SIGNER_PERMISSIONS,
  writeSharedLoginSelection,
  type SharedLoginAccount,
  type SharedLoginAppHelper,
  type SharedLoginClient,
  type SharedLoginRemoteSignerSession,
  type SharedLoginSelection,
  type SharedLoginStartupResolution,
  type SharedLoginStorage,
} from "@iris/identity/sharedLogin"
import {type Signer, User} from "@/lib/nostr"
import {useUserStore} from "@/stores/user"
import type {Event} from "nostr-tools"

export {
  getSharedLoginBackupUrl,
  IRIS_LOGIN_ENABLED_STORAGE_KEY,
  isSharedLoginUnavailableError,
  readSharedLoginSelection,
  SHARED_LOGIN_REMOTE_SIGNER_PERMISSIONS,
  writeSharedLoginSelection,
  type SharedLoginAccount,
  type SharedLoginAppHelper,
  type SharedLoginClient,
  type SharedLoginRemoteSignerSession,
  type SharedLoginSelection,
  type SharedLoginStartupResolution,
}

function readConfiguredSharedLoginOrigin(): string | undefined {
  const configured = import.meta.env?.VITE_IRIS_LOGIN_ORIGIN
  return typeof configured === "string" && configured.trim().length > 0
    ? configured.trim()
    : undefined
}

function createDefaultHelper(): SharedLoginAppHelper {
  return createSharedLoginAppHelper({
    origin: readConfiguredSharedLoginOrigin(),
  })
}

export let sharedLogin: SharedLoginAppHelper = createDefaultHelper()

export function setSharedLoginForTests(next: SharedLoginAppHelper | null): void {
  sharedLogin.destroy()
  sharedLogin = next ?? createDefaultHelper()
}

export function getSharedLoginOrigin(): string {
  return sharedLogin.getOrigin()
}

export function isSharedLoginEnabled(storage?: SharedLoginStorage | null): boolean {
  return sharedLogin.isEnabled(storage)
}

export function initSharedLoginFlag(): boolean {
  const href =
    typeof window !== "undefined" && typeof window.location?.href === "string"
      ? window.location.href
      : ""
  return sharedLogin.initFlag({href})
}

export function getSharedLoginClient(): SharedLoginClient {
  return sharedLogin.getClient()
}

export function destroySharedLoginClient(): void {
  sharedLogin.destroy()
}

export function createSharedLoginSigner(pubkey: string): Signer {
  const normalizedPubkey = pubkey.trim().toLowerCase()
  return {
    user: async () => new User({pubkey: normalizedPubkey}),
    sign: async (event: Event) => {
      if (event.pubkey !== normalizedPubkey) throw new Error("Signer profile changed")
      const eventSigner = sharedLogin.createEventSigner(normalizedPubkey)
      const signed = await eventSigner.signEvent({
        kind: event.kind,
        created_at: event.created_at,
        tags: event.tags,
        content: event.content,
      })
      return signed.sig
    },
    encrypt: async (recipient, value, scheme = "nip44") => {
      if (scheme !== "nip44") {
        throw new Error("This signer supports NIP-44 encryption")
      }
      const eventSigner = sharedLogin.createEventSigner(normalizedPubkey)
      return eventSigner.nip44Encrypt(recipient.pubkey, value)
    },
    decrypt: async (sender, value, scheme = "nip44") => {
      if (scheme !== "nip44") {
        throw new Error("This signer supports NIP-44 decryption")
      }
      const eventSigner = sharedLogin.createEventSigner(normalizedPubkey)
      return eventSigner.nip44Decrypt(sender.pubkey, value)
    },
  }
}

export function markLocalAccountSelected(pubkey: string): void {
  if (!sharedLogin.isEnabled()) return
  sharedLogin.selectLocalAccount(pubkey)
}

export async function clearLocalStoragePreservingSharedLogin(
  markSignedOut: boolean,
  options: {localOnly?: boolean} = {}
): Promise<void> {
  let savedFlag: string | null = null
  let wasEnabled = false
  try {
    savedFlag = localStorage.getItem(IRIS_LOGIN_ENABLED_STORAGE_KEY)
    wasEnabled = sharedLogin.isEnabled()
  } catch {
    // Storage access is best-effort.
  }
  localStorage.clear()
  try {
    if (savedFlag !== null) {
      localStorage.setItem(IRIS_LOGIN_ENABLED_STORAGE_KEY, savedFlag)
    }
  } catch {
    // Storage access is best-effort.
  }
  if (markSignedOut && wasEnabled) {
    await sharedLogin.signOut(options.localOnly ? {localOnly: true} : undefined)
  }
}

type SharedLoginBootstrapState = {
  publicKey?: string
  privateKey?: string
  nip07Login?: boolean
  linkedDevice?: boolean
  sharedLogin?: boolean
  remoteSigner?: {pubkey: string} | null
}

function hasExistingLocalAuthState(state: SharedLoginBootstrapState): boolean {
  if (state.sharedLogin) return false
  return Boolean(
    state.publicKey?.trim() ||
    state.privateKey?.trim() ||
    state.nip07Login ||
    state.linkedDevice ||
    state.remoteSigner
  )
}

type MaybeAutoEnableSharedLoginOptions = {
  getState?: () => SharedLoginBootstrapState
  setState?: (partial: {
    publicKey: string
    privateKey: string
    remoteSigner: null
    nip07Login: boolean
    sharedLogin: boolean
    linkedDevice: boolean
  }) => void
  initFlag?: () => boolean
  isEnabled?: () => boolean
  resolveStartupSession?: SharedLoginAppHelper["resolveStartupSession"]
  storage?: Pick<Storage, "setItem" | "removeItem"> | null
}

export async function maybeAutoEnableSharedLogin(
  options: MaybeAutoEnableSharedLoginOptions = {}
): Promise<boolean> {
  const initFlag = options.initFlag ?? initSharedLoginFlag
  const isEnabled = options.isEnabled ?? (() => sharedLogin.isEnabled())
  const getState = options.getState ?? (() => useUserStore.getState())
  const setState =
    options.setState ??
    ((partial) => {
      useUserStore.setState(partial)
    })
  const resolveStartupSession =
    options.resolveStartupSession ?? ((opts) => sharedLogin.resolveStartupSession(opts))
  const storage =
    options.storage === undefined
      ? typeof localStorage !== "undefined"
        ? localStorage
        : null
      : options.storage

  const enabled = initFlag()
  const initialState = getState()

  if (!enabled || !isEnabled()) {
    if (initialState.sharedLogin) {
      if (options.setState) {
        setState({
          publicKey: initialState.publicKey ?? "",
          privateKey: initialState.privateKey ?? "",
          remoteSigner: null,
          nip07Login: Boolean(initialState.nip07Login),
          sharedLogin: false,
          linkedDevice: Boolean(initialState.linkedDevice),
        })
      } else {
        useUserStore.getState().setSharedLogin(false)
      }
    }
    return false
  }

  // Never clobber an existing local logged-in account (including persisted myPubKey).
  if (hasExistingLocalAuthState(initialState)) {
    return false
  }

  const currentAccountKind =
    initialState.sharedLogin && initialState.publicKey?.trim() ? "shared" : "none"
  const currentPubkey =
    currentAccountKind === "shared" ? (initialState.publicKey?.trim() ?? null) : null

  let resolution: SharedLoginStartupResolution
  try {
    resolution = await resolveStartupSession({
      currentAccountKind,
      currentPubkey,
      timeoutMs: 3_500,
    })
  } catch {
    return false
  }

  if (!isEnabled()) return false
  const latestState = getState()
  if (hasExistingLocalAuthState(latestState)) {
    return false
  }

  if (resolution.action === "activate") {
    try {
      storage?.removeItem("cashu.ndk.privateKeySignerPrivateKey")
      storage?.setItem("cashu.ndk.pubkey", resolution.account.pubkey)
    } catch {
      // Storage access is best-effort.
    }

    setState({
      publicKey: resolution.account.pubkey,
      privateKey: "",
      remoteSigner: null,
      nip07Login: false,
      sharedLogin: true,
      linkedDevice: false,
    })
    return true
  }

  if (resolution.action === "sign_out" && latestState.sharedLogin) {
    try {
      storage?.removeItem("cashu.ndk.privateKeySignerPrivateKey")
      storage?.removeItem("cashu.ndk.pubkey")
    } catch {
      // Storage access is best-effort.
    }
    setState({
      publicKey: "",
      privateKey: "",
      remoteSigner: null,
      nip07Login: false,
      sharedLogin: false,
      linkedDevice: false,
    })
  }

  return false
}
