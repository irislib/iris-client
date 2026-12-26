import {decode} from "light-bolt11-decoder"
import {sha256} from "@noble/hashes/sha2.js"
import {bytesToHex} from "@noble/hashes/utils.js"
import {verifyEvent, type NostrEvent} from "nostr-tools"

export function positiveMsats(value: string | number): bigint {
  const text = String(value)
  if (!/^[1-9][0-9]*$/.test(text)) throw new Error("Invalid payment amount")
  const amount = BigInt(text)
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Invalid payment amount")
  return amount
}

/** Bind the returned invoice to the exact amount and description we authorized. */
export function validateInvoice(
  invoice: string,
  amountMsats: number | string,
  description: string
) {
  const expected = positiveMsats(amountMsats)
  if (typeof description !== "string") throw new Error("Missing payment description")
  // The decoder's published types omit description_hash, which it supports at runtime.
  const sections = decode(invoice).sections as Array<{name: string; value?: unknown}>
  const amounts = sections.filter((s) => s.name === "amount")
  const hashes = sections.filter((s) => s.name === "description_hash")
  if (amounts.length !== 1 || positiveMsats(String(amounts[0].value)) !== expected)
    throw new Error("Invoice amount does not match the requested amount")
  const expectedHash = bytesToHex(sha256(new TextEncoder().encode(description)))
  if (
    hashes.length !== 1 ||
    hashes[0].value !== expectedHash ||
    sections.some((s) => s.name === "description")
  )
    throw new Error("Invoice description does not match the payment request")
  const paymentHashes = sections.filter((s) => s.name === "payment_hash")
  if (
    paymentHashes.length !== 1 ||
    !/^[0-9a-f]{64}$/.test(String(paymentHashes[0].value))
  )
    throw new Error("Invalid invoice payment hash")
  return {amountMsats: expected.toString(), paymentKey: String(paymentHashes[0].value)}
}

function singleTag(event: NostrEvent, name: string, required = true): string | undefined {
  const tags = event.tags.filter((tag) => tag[0] === name)
  if ((!tags.length && required) || tags.length > 1 || (tags.length && !tags[0][1]))
    throw new Error(`Invalid ${name} tag`)
  return tags[0]?.[1]
}

function verifySignedEvent(event: NostrEvent): boolean {
  // Verify a fresh canonical object; never inherit a caller's cached verification flag.
  const {id, pubkey, created_at, kind, tags, content, sig} = event
  return verifyEvent({id, pubkey, created_at, kind, tags, content, sig})
}

/** Validate receipt/request signatures and their invoice/recipient/target bindings. */
export function readBoundZapReceipt(receipt: NostrEvent) {
  if (receipt.kind !== 9735 || !verifySignedEvent(receipt))
    throw new Error("Invalid zap receipt")
  const description = singleTag(receipt, "description")!
  const request: NostrEvent = JSON.parse(description)
  if (request.kind !== 9734 || !verifySignedEvent(request))
    throw new Error("Invalid zap request")
  const recipient = singleTag(request, "p")!
  if (!/^[0-9a-f]{64}$/.test(recipient) || singleTag(receipt, "p") !== recipient)
    throw new Error("Zap recipient mismatch")
  for (const tag of ["e", "a"]) {
    if (singleTag(request, tag, false) !== singleTag(receipt, tag, false))
      throw new Error("Zap target mismatch")
  }
  const sender = singleTag(receipt, "P", false)
  if (sender && sender !== request.pubkey) throw new Error("Zap sender mismatch")
  const invoice = singleTag(receipt, "bolt11")!
  const amount = decode(invoice).sections.find((s) => s.name === "amount")?.value
  const requestedAmount = singleTag(request, "amount", false)
  const bound = validateInvoice(invoice, requestedAmount ?? String(amount), description)
  return {request, recipient, invoice, ...bound}
}
