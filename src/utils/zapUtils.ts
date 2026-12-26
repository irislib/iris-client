import {AppEvent, Signer, CacheMode} from "@/lib/nostr"
import {type NostrEvent} from "nostr-tools"
import {makeZapRequest} from "nostr-tools/nip57"
import {nostr, DEFAULT_RELAYS} from "@/utils/nostrClient"
import {KIND_ZAP_RECEIPT} from "@/utils/constants"
import {bech32} from "@scure/base"
import debug from "debug"
import {getEventGroup, inheritGroupTags} from "@/groups/activity"
import {publishGroupEvent} from "@/groups/publish"
import {positiveMsats, validateInvoice, readBoundZapReceipt} from "./zapValidation"

const log = debug("iris:zapUtils")

export function getZappingUser(event: AppEvent, npub = true) {
  const description = event.tags?.find((t) => t[0] === "description")?.[1]
  if (!description) {
    return null
  }
  let obj
  try {
    obj = JSON.parse(description)
  } catch (e) {
    return null
  }
  if (!obj || typeof obj.pubkey !== "string" || !/^[0-9a-f]{64}$/.test(obj.pubkey))
    return null
  return obj.pubkey
}

export async function getZapAmount(event: AppEvent) {
  return (await parseZapReceipt(event))?.amount ?? 0
}

/** Report the running zap total for an event as receipts arrive. Returns a stop function. */
export function watchZappedAmount(event: AppEvent, onAmount: (amount: number) => void) {
  let zappedAmount = 0
  let stopped = false
  const payments = new Set<string>()
  const sub = nostr().subscribe({kinds: [KIND_ZAP_RECEIPT], ["#e"]: [event.id]})
  sub.on("event", async (receipt: AppEvent) => {
    const zap = await parseZapReceipt(receipt)
    if (stopped || !zap || payments.has(zap.paymentKey)) return
    payments.add(zap.paymentKey)
    zappedAmount += zap.amount
    onAmount(zappedAmount)
  })
  return () => {
    stopped = true
    sub.stop()
  }
}

/**
 * Creates a zap invoice manually by fetching LNURL data and creating a zap request
 * @param target - Either {event: AppEvent} for event zap or {pubkey: string} for profile zap
 * @param amountMsats - Amount in millisatoshis
 * @param comment - Optional zap comment
 * @param lud16 - Lightning address (e.g. user@domain.com)
 * @param signer - NostrClient signer to sign the zap request
 * @param isDonation - If true, adds "irisdonation" tag to the zap request
 * @returns Lightning invoice string
 */
async function createZapInvoiceInternal(
  target: {event: AppEvent} | {pubkey: string},
  amountMsats: number,
  comment: string,
  lud16: string,
  signer: Signer,
  isDonation = false
): Promise<string> {
  positiveMsats(amountMsats)
  // Fetch LNURL data
  const lnurlEndpoint = lightningEndpoint(lud16)

  const lnurlResponse = await fetch(lnurlEndpoint)
  if (!lnurlResponse.ok) {
    throw new Error(`Failed to fetch LNURL endpoint: ${lnurlResponse.status}`)
  }

  const lnurlData = await lnurlResponse.json()

  if (!lnurlData.allowsNostr) {
    throw new Error("This lightning address doesn't support Nostr zaps")
  }

  // Get relays from NostrClient pool or use defaults
  const ndkInstance = nostr()
  const connectedRelays = ndkInstance.pool?.connectedRelays()?.map((r) => r.url) || []
  const relaysToUse = connectedRelays.length > 0 ? connectedRelays : DEFAULT_RELAYS

  // Create zap request (event or profile)
  let zapRequest
  if ("event" in target) {
    const rawEvent = target.event.rawEvent ? target.event.rawEvent() : target.event
    zapRequest = makeZapRequest({
      event: rawEvent as NostrEvent,
      amount: amountMsats,
      comment: comment || "",
      relays: relaysToUse.slice(0, 4),
    })
  } else {
    zapRequest = makeZapRequest({
      pubkey: target.pubkey,
      amount: amountMsats,
      comment: comment || "",
      relays: relaysToUse.slice(0, 4),
    })
  }

  if ("event" in target) zapRequest.tags = inheritGroupTags(target.event, zapRequest.tags)

  // Add donation tag if this is a donation zap
  if (isDonation) {
    if (!zapRequest.tags) {
      zapRequest.tags = []
    }
    zapRequest.tags.push(["t", "irisdonation"])
  }

  // Sign the zap request
  const zapRequestEvent = new AppEvent(nostr(), zapRequest)
  await zapRequestEvent.sign(signer)
  if ("event" in target && getEventGroup(target.event))
    await publishGroupEvent(zapRequestEvent)

  // Get the invoice from the LNURL endpoint
  const invoiceUrl = new URL(lnurlData.callback)
  invoiceUrl.searchParams.append("amount", amountMsats.toString())
  const description = JSON.stringify(zapRequestEvent.rawEvent())
  invoiceUrl.searchParams.append("nostr", description)

  const invoiceResponse = await fetch(invoiceUrl.toString())
  if (!invoiceResponse.ok) {
    throw new Error(`Failed to fetch invoice: ${invoiceResponse.status}`)
  }

  const invoiceData = await invoiceResponse.json()
  const invoice = invoiceData.pr

  if (!invoice) {
    throw new Error("No invoice returned from LNURL endpoint")
  }

  validateInvoice(invoice, amountMsats, description)
  return invoice
}

/**
 * Creates a zap invoice for an event
 * @param event - The event to zap
 * @param amountMsats - Amount in millisatoshis
 * @param comment - Optional zap comment
 * @param lud16 - Lightning address (e.g. user@domain.com)
 * @param signer - NostrClient signer to sign the zap request
 * @returns Lightning invoice string
 */
export async function createZapInvoice(
  event: AppEvent,
  amountMsats: number,
  comment: string,
  lud16: string,
  signer: Signer
): Promise<string> {
  return createZapInvoiceInternal({event}, amountMsats, comment, lud16, signer)
}

/**
 * Create and publish a zap request, then get the invoice
 * This combines creating the zap with publishing it to relays
 */
export async function createAndPublishZapInvoice(
  event: AppEvent,
  amountMsats: number,
  comment: string,
  lud16: string,
  signer: Signer
): Promise<string> {
  positiveMsats(amountMsats)
  const lnurlEndpoint = lightningEndpoint(lud16)

  const lnurlResponse = await fetch(lnurlEndpoint)
  if (!lnurlResponse.ok) {
    throw new Error(`Failed to fetch LNURL endpoint: ${lnurlResponse.status}`)
  }

  const lnurlData = await lnurlResponse.json()

  if (!lnurlData.allowsNostr) {
    throw new Error("This lightning address doesn't support Nostr zaps")
  }

  // Get relays from NostrClient pool or use defaults
  const ndkInstance = nostr()
  const connectedRelays = ndkInstance.pool?.connectedRelays()?.map((r) => r.url) || []
  const relaysToUse = connectedRelays.length > 0 ? connectedRelays : DEFAULT_RELAYS

  // Get the raw event which has all required properties
  const rawEvent = event.rawEvent ? event.rawEvent() : event

  // Create event zap request (not profile zap)
  const zapRequest = makeZapRequest({
    event: rawEvent as NostrEvent, // nostr-tools expects Event type
    amount: amountMsats, // nostr-tools expects number, not string
    comment: comment || "",
    relays: relaysToUse.slice(0, 4), // Use first 4 relays as per NIP-57
  })

  zapRequest.tags = inheritGroupTags(event, zapRequest.tags)

  // Sign and PUBLISH the zap request
  const zapRequestEvent = new AppEvent(nostr(), zapRequest)
  await zapRequestEvent.sign(signer)
  if (getEventGroup(event)) {
    await publishGroupEvent(zapRequestEvent)
  } else {
    zapRequestEvent.publish().catch((err) => {
      console.warn("Zap request publish warning (non-fatal):", err)
    })
  }

  // Get the invoice from the LNURL endpoint
  const invoiceUrl = new URL(lnurlData.callback)
  invoiceUrl.searchParams.append("amount", amountMsats.toString())
  const description = JSON.stringify(zapRequestEvent.rawEvent())
  invoiceUrl.searchParams.append("nostr", description)

  const invoiceResponse = await fetch(invoiceUrl.toString())
  if (!invoiceResponse.ok) {
    throw new Error(`Failed to fetch invoice: ${invoiceResponse.status}`)
  }

  const invoiceData = await invoiceResponse.json()
  const invoice = invoiceData.pr

  if (!invoice) {
    throw new Error("No invoice returned from LNURL endpoint")
  }

  validateInvoice(invoice, amountMsats, description)
  return invoice
}

export interface ZapInfo {
  id: string
  amount: number
  pubkey: string
  comment: string
  event: AppEvent
  bolt11?: string // invoice for deduplication
}

const receiptServices = new Map<
  string,
  {expires: number; signer: Promise<string | null>}
>()

async function getReceiptService(recipient: string): Promise<string | null> {
  const cached = receiptServices.get(recipient)
  if (cached && cached.expires > Date.now()) return cached.signer
  const signer = (async () => {
    const user = nostr().getUser({pubkey: recipient})
    await user.fetchProfile()
    const address = user.profile?.lud16 || user.profile?.lud06
    if (!address) return null
    const endpoint = lightningEndpoint(address)
    const response = await fetch(endpoint, {signal: AbortSignal.timeout(10_000)})
    if (!response.ok) return null
    const data = await response.json()
    return data.allowsNostr === true && /^[0-9a-f]{64}$/.test(data.nostrPubkey)
      ? (data.nostrPubkey as string)
      : null
  })().catch(() => null)
  if (receiptServices.size >= 256)
    receiptServices.delete(receiptServices.keys().next().value!)
  receiptServices.set(recipient, {expires: Date.now() + 5 * 60_000, signer})
  // Transient failures must be retryable, rather than hiding receipts for the TTL.
  void signer.then((key) => {
    if (!key && receiptServices.get(recipient)?.signer === signer)
      receiptServices.delete(recipient)
  })
  return signer
}

/** Return a receipt only after invoice, request, and recipient service verification. */
export async function parseZapReceipt(
  zapEvent: AppEvent
): Promise<(ZapInfo & {amountMsats: string; paymentKey: string}) | null> {
  try {
    const bound = readBoundZapReceipt(zapEvent.rawEvent() as NostrEvent)
    // Resolve from the recipient's profile, never an endpoint supplied by the receipt.
    if (zapEvent.pubkey !== (await getReceiptService(bound.recipient))) return null
    return {
      id: zapEvent.id,
      amount: Number(BigInt(bound.amountMsats) / 1000n),
      amountMsats: bound.amountMsats,
      paymentKey: bound.paymentKey,
      pubkey: bound.request.pubkey,
      comment: bound.request.content,
      event: zapEvent,
      bolt11: bound.invoice,
    }
  } catch {
    return null
  }
}

/**
 * Calculate total zap amount from a map of zaps grouped by user
 */
export function calculateTotalZapAmount(zapsByUser: Map<string, ZapInfo[]>): number {
  let total = 0
  for (const userZaps of zapsByUser.values()) {
    for (const zap of userZaps) {
      total += zap.amount
    }
  }
  return total
}

/**
 * Group zaps by user and accumulate amounts
 */
export function groupZapsByUser(
  zaps: ZapInfo[]
): Map<string, {totalAmount: number; zaps: ZapInfo[]}> {
  const grouped = new Map<string, {totalAmount: number; zaps: ZapInfo[]}>()

  for (const zap of zaps) {
    const existing = grouped.get(zap.pubkey)
    if (existing) {
      existing.totalAmount += zap.amount
      existing.zaps.push(zap)
    } else {
      grouped.set(zap.pubkey, {
        totalAmount: zap.amount,
        zaps: [zap],
      })
    }
  }

  return grouped
}

/**
 * Decode bech32 LNURL to https URL
 */
function decodeLNURL(lnurl: string): string {
  const decoded = bech32.decodeToBytes(lnurl)
  return new TextDecoder().decode(decoded.bytes)
}

function lightningEndpoint(address: string): string {
  if (address.toLowerCase().startsWith("lnurl")) {
    const endpoint = new URL(decodeLNURL(address))
    if (endpoint.protocol !== "https:") throw new Error("Invalid payment endpoint")
    return endpoint.toString()
  }
  const [name, domain] = address.split("@")
  if (!name || !domain) throw new Error("Invalid lightning address")
  return `https://${domain}/.well-known/lnurlp/${encodeURIComponent(name)}`
}

/**
 * Get invoice from lightning address or LNURL with optional comment
 */
export async function getLNURLInvoice(
  input: string,
  amountSats: number,
  comment?: string
): Promise<string> {
  positiveMsats(amountSats * 1000)
  const lnurlEndpoint = lightningEndpoint(input)

  const lnurlResponse = await fetch(lnurlEndpoint)
  if (!lnurlResponse.ok) {
    throw new Error(`Failed to fetch LNURL endpoint: ${lnurlResponse.status}`)
  }

  const lnurlData = await lnurlResponse.json()

  const amountMsats = amountSats * 1000
  if (lnurlData.minSendable && amountMsats < lnurlData.minSendable) {
    throw new Error(
      `Amount ${amountSats} is below minimum ${lnurlData.minSendable / 1000} bits`
    )
  }
  if (lnurlData.maxSendable && amountMsats > lnurlData.maxSendable) {
    throw new Error(
      `Amount ${amountSats} exceeds maximum ${lnurlData.maxSendable / 1000} bits`
    )
  }

  const invoiceUrl = new URL(lnurlData.callback)
  invoiceUrl.searchParams.append("amount", amountMsats.toString())

  // Add comment if supported
  const maxCommentLength = lnurlData.commentAllowed || 0
  if (comment && maxCommentLength > 0) {
    const truncated = comment.slice(0, maxCommentLength)
    invoiceUrl.searchParams.append("comment", truncated)
    if (comment.length > maxCommentLength) {
      console.warn(
        `Comment truncated from ${comment.length} to ${maxCommentLength} chars`
      )
    }
  }

  const invoiceResponse = await fetch(invoiceUrl.toString())
  if (!invoiceResponse.ok) {
    throw new Error(`Failed to fetch invoice: ${invoiceResponse.status}`)
  }

  const invoiceData = await invoiceResponse.json()
  if (invoiceData.status === "ERROR") {
    throw new Error(invoiceData.reason || "LNURL server returned error")
  }

  if (!invoiceData.pr) {
    throw new Error("No invoice returned from LNURL endpoint")
  }

  validateInvoice(invoiceData.pr, amountMsats, lnurlData.metadata)
  return invoiceData.pr
}

/**
 * Calculate donation splits for multiple recipients
 * @param baseAmount - Original zap amount in bits (satoshis)
 * @param recipients - Array of recipients with their percentages
 * @param minAmount - Minimum donation amount in bits (default 1)
 * @returns Array of donation amounts for each recipient
 */
export function calculateMultiRecipientDonations(
  baseAmount: number,
  recipients: Array<{recipient: string; percentage: number}>,
  minAmount: number = 1
): Array<{recipient: string; amount: number}> {
  return recipients.map((r) => {
    const donationFromPercentage = Math.floor((baseAmount * r.percentage) / 100)
    const amount = Math.max(donationFromPercentage, minAmount)
    return {
      recipient: r.recipient,
      amount,
    }
  })
}

/**
 * Send donation zaps to multiple recipients
 * Handles both npub and lightning address recipients
 * - For npub: Creates profile zap to the donation recipient
 * - For lightning address: Sends regular Lightning payment (no zap event)
 * @param donations - Array of recipients with amounts to send
 * @param signer - NostrClient signer
 * @param originalEvent - The event that was zapped (unused, kept for compatibility)
 * @param sendPayment - Function to send payment (from wallet provider)
 * @returns Promise that resolves when all donations are processed
 */
export async function sendDonationZaps(
  donations: Array<{recipient: string; amount: number}>,
  signer: Signer,
  originalEvent: AppEvent,
  sendPayment: (invoice: string) => Promise<{preimage?: string} | void>
): Promise<void> {
  const {nip19} = await import("nostr-tools")

  log("💝 DONATION ZAPS: Starting", donations)

  for (const donation of donations) {
    try {
      let lightningAddress: string | null = null
      let recipientPubkey: string | null = null

      // Detect if recipient is npub or lightning address
      if (donation.recipient.startsWith("npub")) {
        // Convert npub to pubkey and fetch profile for lightning address
        const decoded = nip19.decode(donation.recipient)
        if (decoded.type === "npub") {
          recipientPubkey = decoded.data
          log("💝 DONATION: Decoded npub to pubkey:", recipientPubkey)
          // Fetch profile to get lightning address - force relay fetch
          const ndkInstance = nostr()
          const user = ndkInstance.getUser({pubkey: recipientPubkey})
          await user.fetchProfile({cacheUsage: CacheMode.ONLY_RELAY})
          log("💝 DONATION: Full profile:", user.profile)
          lightningAddress = user.profile?.lud16 || user.profile?.lud06 || null
          log("💝 DONATION: Lightning address:", lightningAddress)
        }
      } else if (donation.recipient.includes("@")) {
        // Direct lightning address - just send payment, no zap
        lightningAddress = donation.recipient
        log("💝 DONATION: Direct lightning address:", lightningAddress)
      }

      if (!lightningAddress) {
        log(
          `💝 DONATION: No lightning address found for recipient: ${donation.recipient}`
        )
        continue
      }

      const amountMsats = donation.amount * 1000

      // For npub recipients: create profile zap
      // For lightning addresses: get regular invoice
      let invoice: string
      if (recipientPubkey) {
        log("💝 DONATION: Creating donation zap invoice for pubkey:", recipientPubkey)
        invoice = await createZapInvoiceInternal(
          {pubkey: recipientPubkey},
          amountMsats,
          `donation via iris.to`,
          lightningAddress,
          signer,
          true // Mark as donation zap
        )
        log("💝 DONATION: Created zap invoice:", invoice.slice(0, 50) + "...")
      } else {
        // Regular lightning payment (no zap event)
        log("💝 DONATION: Creating regular invoice for address:", lightningAddress)
        invoice = await getLNURLInvoice(
          lightningAddress,
          donation.amount,
          `donation via iris.to`
        )
        log("💝 DONATION: Created regular invoice:", invoice.slice(0, 50) + "...")
      }

      // Send payment
      log("💝 DONATION: Sending payment...")
      await sendPayment(invoice)
      log("💝 DONATION: Payment sent successfully")
    } catch (error) {
      log(`💝 DONATION: Failed to send donation to ${donation.recipient}:`, error)
      // Continue with other donations even if one fails
    }
  }

  log("💝 DONATION ZAPS: Completed all donations")
}
