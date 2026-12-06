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
  getSharedLoginClient,
  isSharedLoginEnabled,
  markLocalAccountSelected,
  writeSharedLoginSelection,
  type SharedLoginAccount,
} from "@/utils/sharedLogin"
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
    if (!isSharedLoginEnabled()) return
    let active = true
    void getSharedLoginClient()
      .listAccounts({timeoutMs: 3_500})
      .then((accounts) => {
        if (active) setSharedAccounts(accounts)
      })
      .catch(() => {
        // Bridge blocked or offline.
      })
    return () => {
      active = false
    }
  }, [])

  async function sharedLogin(account: SharedLoginAccount) {
    setSignerPending(true)
    setSignerError("")
    try {
      const verifiedPubkey = await getSharedLoginClient().getPublicKey(account.pubkey)
      nostr().signer = createSharedLoginSigner(verifiedPubkey)
      localStorage.removeItem("cashu.ndk.privateKeySignerPrivateKey")
      localStorage.setItem("cashu.ndk.pubkey", verifiedPubkey)
      useUserStore.setState({
        publicKey: verifiedPubkey,
        privateKey: "",
        remoteSigner: null,
        nip07Login: false,
        sharedLogin: true,
        linkedDevice: false,
      })
      writeSharedLoginSelection({
        kind: "shared",
        pubkey: verifiedPubkey,
        ...(account.name ? {name: account.name} : {}),
      })
      setShowLoginDialog(false)
      onClose()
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
        permissions: "sign_event,nip44_encrypt,nip44_decrypt",
      })
      if (!session || controller.signal.aborted) return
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
    if (
      inputPrivateKey &&
      (inputPrivateKey.match(NSEC_NPUB_REGEX) || inputPrivateKey.match(HEX_REGEX))
    ) {
      if (inputPrivateKey && typeof inputPrivateKey === "string") {
        // Handle npub (public key only - view mode)
        if (inputPrivateKey.indexOf("npub1") === 0) {
          const decoded = nip19.decode(inputPrivateKey)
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
        }
        // Handle nsec (private key)
        else if (inputPrivateKey.indexOf("nsec1") === 0) {
          const bytes = nip19.decode(inputPrivateKey).data as Uint8Array
          const hex = bytesToHex(bytes)
          const privateKeySigner = new SecretKeySigner(hex)
          nostr().signer = privateKeySigner
          const publicKey = getPublicKey(bytes)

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
        }
        // Handle hex (assume private key)
        else if (inputPrivateKey.match(HEX_REGEX)) {
          const bytes = hexToBytes(inputPrivateKey)
          const hex = bytesToHex(bytes)
          const privateKeySigner = new SecretKeySigner(hex)
          nostr().signer = privateKeySigner
          const publicKey = getPublicKey(bytes)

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
        }
      }
    }
  }, [inputPrivateKey, onClose, setShowLoginDialog])

  async function extensionLogin() {
    setSignerError("")
    const provider = window.nostr
    if (typeof provider?.getPublicKey !== "function") {
      setExtensionAvailable(false)
      return
    }
    try {
      const publicKey = await provider.getPublicKey()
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
            onClick={() => void sharedLogin(account)}
          >
            Continue as {account.name || `${account.npub.slice(0, 12)}...`} (Iris Login)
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
          <button type="button" className="btn btn-primary" onClick={extensionLogin}>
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
