import {bytesToHex} from "@noble/hashes/utils.js"
import {
  containsSecretKey,
  parseAccountKeyInput,
  type ParsedAccountKeyInput,
} from "@iris/identity/signers"
import {SecretKeySigner} from "@/lib/nostr"
import {ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState} from "react"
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

interface SignInProps {
  onClose: () => void
}

const hasExtension = () => typeof window.nostr?.getPublicKey === "function"

function sanitizeAuthError(error: unknown, fallback: string): string {
  let raw = ""
  if (error instanceof Error) {
    raw = error.message
  } else if (typeof error === "string") {
    raw = error
  }
  const trimmed = raw.trim()
  if (!trimmed || containsSecretKey(trimmed)) {
    return fallback
  }
  return trimmed
}

export default function SignIn({onClose}: SignInProps) {
  const setShowLoginDialog = useUIStore((state) => state.setShowLoginDialog)
  const [inputPrivateKey, setInputPrivateKey] = useState("")

  const [signerPending, setSignerPending] = useState(false)
  const [signerError, setSignerError] = useState("")
  const [sharedAccounts, setSharedAccounts] = useState<SharedLoginAccount[]>([])

  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const keyLoginSeqRef = useRef(0)
  const attemptedAutoKeyRef = useRef("")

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

  useEffect(() => {
    return () => {
      keyLoginSeqRef.current += 1
    }
  }, [])

  const activateSharedAccount = useCallback(
    (pubkey: string) => {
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
      setInputPrivateKey("")
      setShowLoginDialog(false)
      onCloseRef.current()
    },
    [setShowLoginDialog]
  )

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
      onCloseRef.current()
    } catch {
      setSignerError("Could not connect to your signer. Please try again.")
    } finally {
      pairing.current = null
      setSignerPending(false)
    }
  }

  const loginWithParsedKey = useCallback(
    async (parsed: ParsedAccountKeyInput) => {
      const seq = ++keyLoginSeqRef.current
      if (parsed.kind === "public") {
        useUserStore.setState({
          publicKey: parsed.pubkey,
          privateKey: "",
          remoteSigner: null,
          nip07Login: false,
          sharedLogin: false,
          linkedDevice: false,
        })
        markLocalAccountSelected(parsed.pubkey)
        setInputPrivateKey("")
        setShowLoginDialog(false)
        onCloseRef.current()
        return
      }

      setSignerPending(true)
      setSignerError("")
      try {
        if (sharedLogin.isEnabled()) {
          const shared = await sharedLogin.importNsec(parsed.nsec)
          if (keyLoginSeqRef.current !== seq) return
          if (shared) {
            activateSharedAccount(shared.pubkey)
            return
          }
        }
        const hex = bytesToHex(parsed.secretKey)
        const publicKey = parsed.pubkey
        if (keyLoginSeqRef.current !== seq) return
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
        setInputPrivateKey("")
        setShowLoginDialog(false)
        onCloseRef.current()
      } catch (error) {
        if (keyLoginSeqRef.current === seq) {
          setSignerError(sanitizeAuthError(error, "Invalid secret key."))
        }
      } finally {
        parsed.secretKey.fill(0)
        if (keyLoginSeqRef.current === seq) {
          setSignerPending(false)
        }
      }
    },
    [activateSharedAccount, setShowLoginDialog]
  )

  useEffect(() => {
    const trimmed = inputPrivateKey.trim()
    if (!trimmed || trimmed === attemptedAutoKeyRef.current) {
      return
    }
    const parsed = parseAccountKeyInput(trimmed, {
      allowSecretKey: true,
      allowPublicKey: true,
      hexMode: "secret",
    })
    if (!parsed) {
      return
    }
    attemptedAutoKeyRef.current = trimmed
    void loginWithParsedKey(parsed)
  }, [inputPrivateKey, loginWithParsedKey])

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
      onCloseRef.current()
    } catch (error) {
      setSignerError(sanitizeAuthError(error, "Extension login was declined."))
    } finally {
      setSignerPending(false)
    }
  }

  function onPrivateKeyChange(e: ChangeEvent<HTMLInputElement>) {
    const val = e.target.value
    setInputPrivateKey(val)
    if (signerError) setSignerError("")
    if (val.trim() !== attemptedAutoKeyRef.current) {
      attemptedAutoKeyRef.current = ""
    }
  }

  function handleKeyFormSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (signerPending) return
    const trimmed = inputPrivateKey.trim()
    if (!trimmed) return
    const parsed = parseAccountKeyInput(trimmed, {
      allowSecretKey: true,
      allowPublicKey: true,
      hexMode: "secret",
    })
    if (!parsed) {
      setSignerError("Invalid secret or public key.")
      return
    }
    attemptedAutoKeyRef.current = trimmed
    void loginWithParsedKey(parsed)
  }

  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex flex-col items-center gap-4 flex-wrap"
        onSubmit={handleKeyFormSubmit}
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
        {signerError && (
          <div role="alert" className="text-error text-sm text-center">
            {signerError}
          </div>
        )}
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
          autoCapitalize="none"
          spellCheck={false}
          type="password"
          value={inputPrivateKey}
          disabled={signerPending}
          aria-invalid={signerError ? true : undefined}
          className={classNames(
            "input input-bordered w-full min-w-[280px] max-w-[90vw] text-center",
            {
              "input-error":
                Boolean(signerError) ||
                (Boolean(inputPrivateKey) && inputPrivateKey.trim().length < 60),
            }
          )}
          placeholder="Paste secret or public key"
          onChange={onPrivateKeyChange}
        />
      </form>
      <div className="flex flex-col items-center justify-center gap-4 flex-wrap border-t pt-4">
        <button
          type="button"
          className="bg-transparent border-none p-0 text-sm text-base-content/80 hover:text-base-content hover:underline cursor-pointer"
          onClick={onClose}
        >
          Don&apos;t have a profile?
        </button>
        <button type="button" className="btn btn-sm btn-neutral" onClick={onClose}>
          Create profile
        </button>
      </div>
    </div>
  )
}
