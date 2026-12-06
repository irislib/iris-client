import {ChangeEvent, KeyboardEvent, useEffect, useRef, useState} from "react"
import {generateSecretKey, getPublicKey, nip19} from "nostr-tools"
import {AppEvent, SecretKeySigner} from "@/lib/nostr"
import {bytesToHex} from "@noble/hashes/utils.js"
import {useUserStore} from "@/stores/user"
import {useUIStore} from "@/stores/ui"
import {nostr} from "@/utils/nostrClient"
import {
  createSharedLoginSigner,
  getSharedLoginClient,
  isSharedLoginEnabled,
  isSharedLoginUnavailableError,
  markLocalAccountSelected,
  writeSharedLoginSelection,
} from "@/utils/sharedLogin"
import {NSEC_NPUB_REGEX} from "@/utils/validation"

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
    if (inputRef.current) {
      setTimeout(() => {
        inputRef.current?.focus()
      })
    }
  }, [inputRef.current])

  function onNameChange(e: ChangeEvent<HTMLInputElement>) {
    const val = e.target.value
    if (val.match(NSEC_NPUB_REGEX)) {
      e.preventDefault()
      // Handle npub paste - switch to view-only mode
      if (val.indexOf("npub1") === 0) {
        try {
          const decoded = nip19.decode(val)
          const publicKey = decoded.data as string
          setState({
            publicKey,
            privateKey: "", // No private key for view-only mode
            remoteSigner: null,
            nip07Login: false,
            sharedLogin: false,
            linkedDevice: false,
          })
          markLocalAccountSelected(publicKey)
          setShowLoginDialog(false)
          onClose()
        } catch (error) {
          console.error("Invalid npub:", error)
        }
      }
      // Handle nsec paste - full login
      else if (val.indexOf("nsec1") === 0) {
        try {
          const decoded = nip19.decode(val)
          const sk = decoded.data as Uint8Array
          const privateKeyHex = bytesToHex(sk)
          const publicKey = getPublicKey(sk)

          setState({
            privateKey: privateKeyHex,
            publicKey,
            remoteSigner: null,
            nip07Login: false,
            sharedLogin: false,
            linkedDevice: false,
          })
          markLocalAccountSelected(publicKey)

          localStorage.setItem("cashu.ndk.privateKeySignerPrivateKey", privateKeyHex)
          localStorage.setItem("cashu.ndk.pubkey", publicKey)
          const privateKeySigner = new SecretKeySigner(privateKeyHex)
          nostr().signer = privateKeySigner

          setShowLoginDialog(false)
          onClose()
        } catch (error) {
          console.error("Invalid nsec:", error)
        }
      }
    } else {
      setNewUserName(e.target.value)
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      void handleSubmit()
    }
  }

  async function handleSubmit() {
    if (creating) return
    setCreating(true)
    setCreateError("")
    try {
      nostr()
      const trimmedName = newUserName.trim()
      if (isSharedLoginEnabled()) {
        try {
          const created = await getSharedLoginClient().createAccount({
            name: trimmedName || undefined,
          })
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
          writeSharedLoginSelection({
            kind: "shared",
            pubkey: pk,
            ...(trimmedName ? {name: trimmedName} : {}),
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
        } catch (err) {
          if (!isSharedLoginUnavailableError(err)) {
            setCreateError(
              err instanceof Error ? err.message : "Could not create profile."
            )
            return
          }
          // Bridge unavailable or timed out: fall back to local key generation.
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
      void profileEvent.publish(undefined, undefined, undefined, {skipContentTagging: true})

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
          onChange={(e) => onNameChange(e)}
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
      <div
        className="flex flex-col items-center justify-center gap-4 flex-wrap border-t pt-4 cursor-pointer"
        onClick={onClose}
      >
        <span className="hover:underline">Already have a profile?</span>
        <button className="btn btn-sm btn-neutral">Sign in</button>
      </div>
    </div>
  )
}
