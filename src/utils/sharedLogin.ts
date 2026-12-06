import {
  applySharedLoginFlag,
  createSharedLoginClient,
  DEFAULT_SHARED_LOGIN_ORIGIN,
  getSharedLoginBackupUrl,
  IRIS_LOGIN_ENABLED_STORAGE_KEY,
  isSharedLoginEnabled as isSharedLoginEnabledCore,
  isSharedLoginUnavailableError,
  readSharedLoginSelection,
  writeSharedLoginSelection,
  type SharedLoginAccount,
  type SharedLoginClient,
  type SharedLoginSelection,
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
  writeSharedLoginSelection,
  type SharedLoginAccount,
  type SharedLoginSelection,
}

let client: SharedLoginClient | null = null

function readConfiguredSharedLoginOrigin(): string | undefined {
  const configured = import.meta.env?.VITE_IRIS_LOGIN_ORIGIN
  return typeof configured === "string" && configured.trim().length > 0
    ? configured.trim()
    : undefined
}

function hasConfiguredSharedLoginOrigin(): boolean {
  return readConfiguredSharedLoginOrigin() !== undefined
}

export function getSharedLoginOrigin(): string {
  return readConfiguredSharedLoginOrigin() ?? DEFAULT_SHARED_LOGIN_ORIGIN
}

export function isSharedLoginEnabled(storage?: SharedLoginStorage | null): boolean {
  return isSharedLoginEnabledCore(storage, {
    defaultEnabled: hasConfiguredSharedLoginOrigin() ? true : undefined,
  })
}

export function initSharedLoginFlag(): boolean {
  const href =
    typeof window !== "undefined" && typeof window.location?.href === "string"
      ? window.location.href
      : ""
  const result = applySharedLoginFlag({
    href,
    defaultEnabled: hasConfiguredSharedLoginOrigin() ? true : undefined,
  })
  if (!result.enabled) {
    destroySharedLoginClient()
  }
  return result.enabled
}

export function getSharedLoginClient(): SharedLoginClient {
  if (!isSharedLoginEnabled()) {
    throw new Error("Shared login is disabled.")
  }
  if (!client) {
    client = createSharedLoginClient({
      origin: getSharedLoginOrigin(),
    })
  }
  return client
}

export function destroySharedLoginClient(): void {
  if (client) {
    client.destroy()
    client = null
  }
}

export function createSharedLoginSigner(pubkey: string): Signer {
  const normalizedPubkey = pubkey.trim().toLowerCase()
  return {
    user: async () => new User({pubkey: normalizedPubkey}),
    sign: async (event: Event) => {
      if (event.pubkey !== normalizedPubkey) throw new Error("Signer profile changed")
      const eventSigner = getSharedLoginClient().createEventSigner(normalizedPubkey)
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
      const eventSigner = getSharedLoginClient().createEventSigner(normalizedPubkey)
      return eventSigner.nip44Encrypt(recipient.pubkey, value)
    },
    decrypt: async (sender, value, scheme = "nip44") => {
      if (scheme !== "nip44") {
        throw new Error("This signer supports NIP-44 decryption")
      }
      const eventSigner = getSharedLoginClient().createEventSigner(normalizedPubkey)
      return eventSigner.nip44Decrypt(sender.pubkey, value)
    },
  }
}

export function markLocalAccountSelected(pubkey: string): void {
  if (!isSharedLoginEnabled()) return
  writeSharedLoginSelection({kind: "local", pubkey})
}

export function clearLocalStoragePreservingSharedLogin(markSignedOut: boolean): void {
  let savedFlag: string | null = null
  let wasEnabled = false
  try {
    savedFlag = localStorage.getItem(IRIS_LOGIN_ENABLED_STORAGE_KEY)
    wasEnabled = isSharedLoginEnabled()
  } catch {
    // Storage access is best-effort.
  }
  localStorage.clear()
  try {
    if (savedFlag !== null) {
      localStorage.setItem(IRIS_LOGIN_ENABLED_STORAGE_KEY, savedFlag)
    }
    if (markSignedOut && wasEnabled) {
      writeSharedLoginSelection({kind: "signed_out"})
    }
  } catch {
    // Storage access is best-effort.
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

function hasExistingAuthState(state: SharedLoginBootstrapState): boolean {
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
  readSelection?: () => SharedLoginSelection | null
  writeSelection?: (selection: SharedLoginSelection | null) => void
  listAccounts?: () => Promise<SharedLoginAccount[]>
  storage?: Pick<Storage, "setItem" | "removeItem"> | null
}

export async function maybeAutoEnableSharedLogin(
  options: MaybeAutoEnableSharedLoginOptions = {}
): Promise<boolean> {
  const initFlag = options.initFlag ?? initSharedLoginFlag
  const isEnabled = options.isEnabled ?? (() => isSharedLoginEnabled())
  const getState = options.getState ?? (() => useUserStore.getState())
  const setState =
    options.setState ??
    ((partial) => {
      useUserStore.setState(partial)
    })
  const readSelection = options.readSelection ?? (() => readSharedLoginSelection())
  const writeSelection =
    options.writeSelection ?? ((selection) => writeSharedLoginSelection(selection))
  const listAccounts =
    options.listAccounts ??
    (() => getSharedLoginClient().listAccounts({timeoutMs: 3_500}))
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
      useUserStore.getState().setSharedLogin(false)
    }
    return false
  }

  // Never clobber an existing logged-in account (including persisted myPubKey).
  if (hasExistingAuthState(initialState)) {
    return false
  }

  const selection = readSelection()
  if (selection?.kind === "signed_out" || selection?.kind === "local") {
    return false
  }

  let sharedAccounts: SharedLoginAccount[]
  try {
    sharedAccounts = await listAccounts()
  } catch {
    // Bridge blocked, offline, or slow: keep browsing and login dialog usable.
    return false
  }

  if (!isEnabled()) return false
  const latestState = getState()
  if (hasExistingAuthState(latestState)) {
    return false
  }
  const latestSelection = readSelection()
  if (latestSelection?.kind === "signed_out" || latestSelection?.kind === "local") {
    return false
  }

  const preferred =
    latestSelection?.kind === "shared"
      ? sharedAccounts.find((account) => account.pubkey === latestSelection.pubkey)
      : undefined
  const target = preferred ?? sharedAccounts.at(-1)
  if (!target) {
    if (latestSelection?.kind === "shared") {
      writeSelection(null)
    }
    return false
  }

  try {
    storage?.removeItem("cashu.ndk.privateKeySignerPrivateKey")
    storage?.setItem("cashu.ndk.pubkey", target.pubkey)
  } catch {
    // Storage access is best-effort.
  }

  setState({
    publicKey: target.pubkey,
    privateKey: "",
    remoteSigner: null,
    nip07Login: false,
    sharedLogin: true,
    linkedDevice: false,
  })
  writeSelection({
    kind: "shared",
    pubkey: target.pubkey,
    ...(target.name ? {name: target.name} : {}),
  })
  return true
}
