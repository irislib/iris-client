import {
  ChangeEvent,
  ClipboardEvent,
  KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react"
import {containsSecretKey, SECRET_KEY_NAME_ERROR} from "@iris/identity/signers"
import {generateSecretKey, getPublicKey, nip19} from "nostr-tools"
import {AppEvent, SecretKeySigner} from "@/lib/nostr"
import {bytesToHex} from "@noble/hashes/utils.js"
import {useUserStore} from "@/stores/user"
import {useUIStore} from "@/stores/ui"
import {nostr} from "@/utils/nostrClient"
import {
  createSharedLoginSigner,
  markLocalAccountSelected,
  sharedLogin,
} from "@/utils/sharedLogin"

interface SignUpProps {
  onClose: () => void
}

export default function SignUp({onClose}: SignUpProps) {
  const [newUserName, setNewUserName] = useState("")
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState("")
  const {setShowLoginDialog} = useUIStore()
  const inputRef = useRef<HTMLInputElement>(null)
  const setState = useUserStore.setState

  useEffect(() => {
    const timer = window.setTimeout(() => {
      inputRef.current?.focus()
    })
    return () => window.clearTimeout(timer)
  }, [])

  function rejectSecretKeyInName() {
    setNewUserName("")
    if (inputRef.current) {
      inputRef.current.value = ""
    }
    setCreateError(SECRET_KEY_NAME_ERROR)
  }

  function onNamePaste(e: ClipboardEvent<HTMLInputElement>) {
    const pasted = e.clipboardData?.getData("text") ?? ""
    if (containsSecretKey(pasted)) {
      e.preventDefault()
      rejectSecretKeyInName()
    }
  }

  function onNameChange(e: ChangeEvent<HTMLInputElement>) {
    const val = e.target.value
    if (containsSecretKey(val)) {
      rejectSecretKeyInName()
      return
    }
    setNewUserName(val)
    if (createError) setCreateError("")
  }

  function handleKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      void handleSubmit()
    }
  }

  async function handleSubmit() {
    if (creating) return
    const rawName = inputRef.current?.value ?? newUserName
    if (containsSecretKey(newUserName) || containsSecretKey(rawName)) {
      rejectSecretKeyInName()
      return
    }
    setCreating(true)
    setCreateError("")
    try {
      nostr()
      const trimmedName = newUserName.trim()
      if (sharedLogin.isEnabled()) {
        try {
          const created = await sharedLogin.createAccount({
            name: trimmedName || undefined,
          })
          if (created) {
            const pk = created.pubkey
            const npub = nip19.npubEncode(pk)
            nostr().signer = createSharedLoginSigner(pk)
            localStorage.removeItem("cashu.ndk.privateKeySignerPrivateKey")
            localStorage.setItem("cashu.ndk.pubkey", pk)
            setState({
              privateKey: "",
              publicKey: pk,
              remoteSigner: null,
              nip07Login: false,
              sharedLogin: true,
              walletConnect: true,
              linkedDevice: false,
            })
            const profileEvent = new AppEvent(nostr())
            profileEvent.kind = 0
            profileEvent.content = JSON.stringify(
              trimmedName ? {display_name: trimmedName, lud16: `${npub}@npub.cash`} : {}
            )
            void profileEvent.publish(undefined, undefined, undefined, {
              skipContentTagging: true,
            })
            setShowLoginDialog(false)
            return
          }
        } catch (err) {
          const message = err instanceof Error ? err.message.trim() : ""
          setCreateError(
            message && !containsSecretKey(message) ? message : "Could not create profile."
          )
          return
        }
      }

      const sk = generateSecretKey()
      const pk = getPublicKey(sk)
      const npub = nip19.npubEncode(pk)
      const privateKeyHex = bytesToHex(sk)

      // Update user store directly
      setState({
        privateKey: privateKeyHex,
        publicKey: pk,
        remoteSigner: null,
        nip07Login: false,
        sharedLogin: false,
        walletConnect: true,
        linkedDevice: false,
      })
      markLocalAccountSelected(pk)

      // Keep these for backward compatibility
      localStorage.setItem("cashu.ndk.privateKeySignerPrivateKey", privateKeyHex)
      localStorage.setItem("cashu.ndk.pubkey", pk)
      const privateKeySigner = new SecretKeySigner(privateKeyHex)
      nostr().signer = privateKeySigner

      // Even a nameless new identity needs an authoritative empty profile document
      // so later edits never have to guess whether existing metadata failed to load.
      const profileEvent = new AppEvent(nostr())
      profileEvent.kind = 0
      profileEvent.content = JSON.stringify(
        trimmedName ? {display_name: trimmedName, lud16: `${npub}@npub.cash`} : {}
      )
      void profileEvent.publish(undefined, undefined, undefined, {
        skipContentTagging: true,
      })

      setShowLoginDialog(false)
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex flex-col items-center gap-4 flex-wrap"
        onSubmit={(e) => {
          e.preventDefault()
          void handleSubmit()
        }}
        onKeyDown={handleKeyDown}
      >
        <h1 className="text-2xl font-bold">Create profile</h1>
        <input
          ref={inputRef}
          autoComplete="name"
          autoFocus
          className="input input-bordered"
          type="text"
          placeholder="What's your name?"
          value={newUserName}
          disabled={creating}
          aria-invalid={createError ? true : undefined}
          onPaste={onNamePaste}
          onChange={onNameChange}
        />
        {createError && (
          <div role="alert" className="text-error text-sm text-center">
            {createError}
          </div>
        )}
        <button className="btn btn-primary" type="submit" disabled={creating}>
          {creating ? "Creating..." : "Create profile"}
        </button>
      </form>
      <div className="flex flex-col items-center justify-center gap-4 flex-wrap border-t pt-4">
        <button
          type="button"
          className="bg-transparent border-none p-0 text-sm text-base-content/80 hover:text-base-content hover:underline cursor-pointer"
          onClick={onClose}
        >
          Already have a profile?
        </button>
        <button type="button" className="btn btn-sm btn-neutral" onClick={onClose}>
          Sign in
        </button>
      </div>
    </div>
  )
}
