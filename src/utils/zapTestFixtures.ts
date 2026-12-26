import {bech32} from "@scure/base"
import {sha256} from "@noble/hashes/sha2.js"
import {finalizeEvent, generateSecretKey, getPublicKey} from "nostr-tools"

// Synthetic nonpayable invoices: real BOLT11 encoding, zero signature, no payment route.
export function testInvoice(description: string, msats = 21000, hash = true) {
  const field = (tag: number, bytes: Uint8Array) => {
    const words = bech32.toWords(bytes)
    return [tag, words.length >> 5, words.length & 31, ...words]
  }
  return bech32.encode(
    msats ? `lnbc${msats * 10}p` : "lnbc",
    [
      ...Array(7).fill(0),
      ...field(1, new Uint8Array(32).fill(1)),
      ...(hash ? field(23, sha256(new TextEncoder().encode(description))) : []),
      ...Array(104).fill(0),
    ],
    2000
  )
}

export function testReceipt(
  options: {amount?: number; wrongHash?: boolean; service?: Uint8Array} = {}
) {
  const sender = generateSecretKey()
  const recipient = getPublicKey(generateSecretKey())
  const service = options.service ?? generateSecretKey()
  const request = finalizeEvent(
    {
      kind: 9734,
      created_at: 1700000000,
      content: "Thank you 🌱",
      tags: [
        ["p", recipient],
        ["e", "e".repeat(64)],
        ["amount", "21000"],
        ["relays", "wss://relay.invalid"],
      ],
    },
    sender
  )
  const description = JSON.stringify(request)
  const receipt = finalizeEvent(
    {
      kind: 9735,
      created_at: 1700000001,
      content: "",
      tags: [
        ["p", recipient],
        ["e", "e".repeat(64)],
        ["P", request.pubkey],
        ["description", description],
        [
          "bolt11",
          testInvoice(options.wrongHash ? "wrong" : description, options.amount),
        ],
      ],
    },
    service
  )
  return {receipt, request, recipient, service}
}
