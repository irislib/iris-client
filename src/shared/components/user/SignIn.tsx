import {hexToBytes, bytesToHex} from "@noble/hashes/utils.js"
import {SecretKeySigner} from "@/lib/nostr"
import {ChangeEvent, useEffect, useRef, useState} from "react"
import {getPublicKey, nip19} from "nostr-tools"
import {useUserStore} from "@/stores/user"
import {useUIStore} from "@/stores/ui"
import classNames from "classnames"
import {nostr} from "@/utils/nostrClient"
import {
  createSharedLoginSigner,
  markLocalAccountSelected,
  sharedLogin,
  SHARED_LOGIN_REMOTE_SIGNER_PERMISSIONS,
  type SharedLoginAccount,
} from "@/utils/sharedLogin"
import animalName from "@/utils/AnimalName"
import {NSEC_NPUB_REGEX, HEX_REGEX} from "@/utils/validation"

interface SignInProps {
  onClose: () => void
}

const hasExtension = () => typeof window.nostr?.getPublicKey === "function"

export default function SignIn({onClose}: SignInProps) {
  const setShowLoginDialog = useUIStore((state) => state.setShowLoginDialog)
  const [inputPrivateKey, setInputPrivateKey] = useState("")

  const [signerPending, setSignerPending] = useState(false)
  const [signerError, setSignerError] = useState("")
  const [sharedAccounts, setSharedAccounts] = useState<SharedLoginAccount[]>([])

  const [extensionAvailable, setExtensionAvailable] = useState(hasExtension)
  useEffect(() => {
    // NIP-07 providers can be injected after the dialog opens.
    const timer = window.setInterval(() => setExtensionAvailable(hasExtension()), 500)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!sharedLogin.isEnabled()) return
    let active = true
    void sharedLogin
      .getSession({timeoutMs: 3_500})
      .then((session) => {
        if (active) setSharedAccounts(session.accounts)
      })
      .catch(() => {
        // Bridge blocked or offline.
      })
    return () => {
      active = false
    }
  }, [])

  function activateSharedAccount(pubkey: string) {
    nostr().signer = createSharedLoginSigner(pubkey)
    localStorage.removeItem("cashu.ndk.privateKeySignerPrivateKey")
    localStorage.setItem("cashu.ndk.pubkey", pubkey)
    useUserStore.setState({
      publicKey: pubkey,
      privateKey: "",
      remoteSigner: null,
      nip07Login: false,
      sharedLogin: true,
      linkedDevice: false,
    })
    setShowLoginDialog(false)
    onClose()
  }

  async function loginWithSharedAccount(account: SharedLoginAccount) {
    setSignerPending(true)
    setSignerError("")
    try {
      const verifiedPubkey = await sharedLogin.getClient().getPublicKey(account.pubkey)
      await sharedLogin.selectSharedAccount(
        verifiedPubkey,
        account.name ? {name: account.name} : undefined
      )
      activateSharedAccount(verifiedPubkey)
    } catch {
      setSignerError("Could not connect to Iris Login. Please try again.")
    } finally {
      setSignerPending(false)
    }
  }

  const pairing = useRef<AbortController | null>(null)
  useEffect(() => () => pairing.current?.abort(), [])

  async function remoteLogin() {
    if (pairing.current) return
    const controller = new AbortController()
    pairing.current = controller
    setSignerPending(true)
    setSignerError("")
    try {
      const {requestBrowserSigner} = await import("@iris/identity/browserSigner")
      const session = await requestBrowserSigner({
        name: CONFIG.appName,
        signal: controller.signal,
        permissions: SHARED_LOGIN_REMOTE_SIGNER_PERMISSIONS,
      })
      if (!session || controller.signal.aborted) return
      if (sharedLogin.isEnabled()) {
        const shared = await sharedLogin.importRemoteSigner(session, {
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        if (shared) {
          activateSharedAccount(shared.pubkey)
          return
        }
      }
      localStorage.removeItem("cashu.ndk.privateKeySignerPrivateKey")
      localStorage.setItem("cashu.ndk.pubkey", session.pubkey)
      useUserStore.setState({
        publicKey: session.pubkey,
        privateKey: "",
        remoteSigner: session,
        nip07Login: false,
        sharedLogin: false,
        linkedDevice: false,
      })
      markLocalAccountSelected(session.pubkey)
      setShowLoginDialog(false)
      onClose()
    } catch {
      setSignerError("Could not connect to your signer. Please try again.")
    } finally {
      pairing.current = null
      setSignerPending(false)
    }
  }

  useEffect(() => {
    const trimmed = inputPrivateKey.trim()
    if (!trimmed || (!trimmed.match(NSEC_NPUB_REGEX) && !trimmed.match(HEX_REGEX))) {
      return
    }
    // Handle npub (public key only - view mode, always local)
    if (trimmed.startsWith("npub1")) {
      const decoded = nip19.decode(trimmed)
      const publicKey = decoded.data as string
      useUserStore.setState({
        publicKey,
        privateKey: "",
        remoteSigner: null,
        nip07Login: false,
        sharedLogin: false,
        linkedDevice: false,
      })
      markLocalAccountSelected(publicKey)
      setShowLoginDialog(false)
      onClose()
      return
    }
    // Handle nsec or 64-char hex secret key
    let cancelled = false
    void (async () => {
      setSignerPending(true)
      setSignerError("")
      try {
        if (sharedLogin.isEnabled()) {
          const shared = await sharedLogin.importNsec(trimmed)
          if (cancelled) return
          if (shared) {
            activateSharedAccount(shared.pubkey)
            return
          }
        }
        const bytes = trimmed.startsWith("nsec1")
          ? (nip19.decode(trimmed).data as Uint8Array)
          : hexToBytes(trimmed)
        const hex = bytesToHex(bytes)
        const publicKey = getPublicKey(bytes)
        bytes.fill(0)
        if (cancelled) return
        const privateKeySigner = new SecretKeySigner(hex)
        nostr().signer = privateKeySigner

        useUserStore.setState({
          privateKey: hex,
          publicKey,
          remoteSigner: null,
          nip07Login: false,
          sharedLogin: false,
          linkedDevice: false,
        })
        markLocalAccountSelected(publicKey)
        localStorage.setItem("cashu.ndk.privateKeySignerPrivateKey", hex)
        localStorage.setItem("cashu.ndk.pubkey", publicKey)
        setShowLoginDialog(false)
        onClose()
      } catch (error) {
        if (!cancelled) {
          setSignerError(error instanceof Error ? error.message : "Invalid secret key.")
        }
      } finally {
        if (!cancelled) setSignerPending(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [inputPrivateKey, onClose, setShowLoginDialog])

  async function extensionLogin() {
    setSignerError("")
    const provider = window.nostr
    if (typeof provider?.getPublicKey !== "function") {
      setExtensionAvailable(false)
      return
    }
    setSignerPending(true)
    try {
      const publicKey = await provider.getPublicKey()
      if (sharedLogin.isEnabled()) {
        const shared = await sharedLogin.registerExtension({pubkey: publicKey})
        if (shared) {
          activateSharedAccount(shared.pubkey)
          return
        }
      }
      useUserStore.setState({
        publicKey,
        privateKey: "",
        remoteSigner: null,
        nip07Login: true,
        sharedLogin: false,
        linkedDevice: false,
      })
      markLocalAccountSelected(publicKey)
      setShowLoginDialog(false)
      onClose()
    } catch (error) {
      setSignerError(
        error instanceof Error ? error.message : "Extension login was declined."
      )
    } finally {
      setSignerPending(false)
    }
  }

  function onPrivateKeyChange(e: ChangeEvent<HTMLInputElement>) {
    setInputPrivateKey(e.target.value)
  }

  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex flex-col items-center gap-4 flex-wrap"
        onSubmit={(e) => e.preventDefault()}
      >
        <h1 className="text-2xl font-bold">Sign in</h1>
        {sharedAccounts.map((account) => (
          <button
            key={account.pubkey}
            type="button"
            className="btn btn-primary"
            disabled={signerPending}
            onClick={() => void loginWithSharedAccount(account)}
          >
            Continue as {account.name || animalName(account.pubkey)} (Iris Login)
          </button>
        ))}
        <button
          type="button"
          className="btn btn-neutral"
          disabled={signerPending}
          onClick={remoteLogin}
        >
          Sign in with remote signer
        </button>
        {signerError && <div role="alert">{signerError}</div>}
        {extensionAvailable && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={signerPending}
            onClick={extensionLogin}
          >
            Nostr Extension Login
          </button>
        )}
        <input
          autoComplete="nsec"
          type="password"
          className={classNames(
            "input input-bordered w-full min-w-[280px] max-w-[90vw] text-center",
            {
              "input-error": inputPrivateKey && inputPrivateKey.length < 60,
            }
          )}
          placeholder="Paste secret or public key"
          onChange={(e) => onPrivateKeyChange(e)}
        />
      </form>
      <div
        className="flex flex-col items-center justify-center gap-4 flex-wrap border-t pt-4 cursor-pointer"
        onClick={onClose}
      >
        <span className="hover:underline">Don&apos;t have a profile?</span>
        <button className="btn btn-sm btn-neutral">Create profile</button>
      </div>
    </div>
  )
}
