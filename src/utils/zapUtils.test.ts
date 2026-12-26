import {beforeEach, describe, expect, it, vi} from "vitest"
import {finalizeEvent, generateSecretKey, getPublicKey, nip19} from "nostr-tools"
import {testInvoice, testReceipt} from "./zapTestFixtures"

const mocks = vi.hoisted(() => ({
  profile: {lud16: "recipient@payments.invalid"},
  publish: vi.fn(async () => {}),
  listener: undefined as undefined | ((event: unknown) => Promise<void>),
  stop: vi.fn(),
}))
vi.mock("@/lib/nostr", async () => {
  const {finalizeEvent, generateSecretKey} = await import("nostr-tools")
  const key = generateSecretKey()
  return {
    CacheMode: {ONLY_RELAY: 2},
    AppEvent: class {
      constructor(_client: unknown, data: object) {
        Object.assign(this, data)
      }
      tags: string[][] = []
      rawEvent() {
        return {...this}
      }
      async sign() {
        Object.assign(
          this,
          finalizeEvent({kind: 9734, created_at: 1700000000, content: "", ...this}, key)
        )
      }
      publish = mocks.publish
      tagValue(name: string) {
        return this.tags.find((t) => t[0] === name)?.[1]
      }
    },
  }
})
vi.mock("@/utils/nostrClient", () => ({
  DEFAULT_RELAYS: ["wss://relay.invalid"],
  nostr: () => ({
    signer: {},
    pool: {connectedRelays: () => []},
    getUser: () => ({profile: mocks.profile, fetchProfile: async () => mocks.profile}),
    subscribe: () => ({
      on: (_name: string, callback: typeof mocks.listener) => {
        mocks.listener = callback
      },
      stop: mocks.stop,
    }),
  }),
}))
vi.mock("@/groups/activity", () => ({
  getEventGroup: () => undefined,
  inheritGroupTags: (_event: unknown, tags: unknown) => tags,
}))
vi.mock("@/groups/publish", () => ({publishGroupEvent: vi.fn()}))
vi.mock("@/stores/paymentMetadata", () => ({savePaymentMetadata: vi.fn()}))
// Keep the modal on the same real invoice helpers while avoiding unrelated app initialization.
vi.mock("@/utils/nostr", async () => await import("./zapUtils"))

import {AppEvent, type Signer} from "@/lib/nostr"
import {
  createAndPublishZapInvoice,
  createZapInvoice,
  getLNURLInvoice,
  parseZapReceipt,
  getZapAmount,
  sendDonationZaps,
  watchZappedAmount,
} from "./zapUtils"
import {useZapModalHandlers} from "@/shared/components/event/ZapModal/useZapModalHandlers"

const signer = {} as Signer
const event = new AppEvent(
  undefined,
  finalizeEvent(
    {kind: 1, created_at: 1700000000, tags: [], content: "post"},
    generateSecretKey()
  )
)
const metadata = '[ ["text/plain", "Payment 🌱"] ]'
let wrongAmount = false
let wrongHash = false
let receiptSigner = ""
let serverFailure = false

beforeEach(() => {
  vi.clearAllMocks()
  wrongAmount = wrongHash = serverFailure = false
  receiptSigner = ""
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = new URL(input)
      if (serverFailure) throw new Error("offline")
      if (url.pathname.includes("/.well-known/lnurlp/"))
        return {
          ok: true,
          json: async () => ({
            allowsNostr: true,
            nostrPubkey: receiptSigner,
            callback: "https://payments.invalid/invoice",
            metadata,
          }),
        }
      if (url.hostname !== "payments.invalid" || url.pathname !== "/invoice")
        throw new Error("Unexpected test URL")
      const description = url.searchParams.get("nostr") ?? metadata
      return {
        ok: true,
        json: async () => ({
          pr: testInvoice(
            wrongHash ? "wrong" : description,
            wrongAmount ? 100000000 : Number(url.searchParams.get("amount"))
          ),
        }),
      }
    })
  )
})

describe("payment entry points", () => {
  for (const [label, create] of [
    ["one-click and bulk", createAndPublishZapInvoice],
    ["modal", createZapInvoice],
  ] as const) {
    it.each(["amount", "hash"])(
      `${label} rejects wrong %s before the wallet`,
      async (mismatch) => {
        wrongAmount = mismatch === "amount"
        wrongHash = mismatch === "hash"
        const pay = vi.fn()
        await expect(
          create(event, 21000, "hello", mocks.profile.lud16, signer).then(pay)
        ).rejects.toThrow()
        expect(pay).not.toHaveBeenCalled()
      }
    )
    it(`${label} allows a bound invoice`, async () => {
      const pay = vi.fn()
      await create(event, 21000, "hello", mocks.profile.lud16, signer).then(pay)
      expect(pay).toHaveBeenCalledOnce()
    })
  }
  it.each(["amount", "hash"])(
    "Cashu address invoice rejects wrong %s before melt authorization",
    async (mismatch) => {
      wrongAmount = mismatch === "amount"
      wrongHash = mismatch === "hash"
      const quote = vi.fn()
      const payMeltQuote = vi.fn()
      await expect(
        getLNURLInvoice(mocks.profile.lud16, 21, "hello").then(quote).then(payMeltQuote)
      ).rejects.toThrow()
      expect(quote).not.toHaveBeenCalled()
      expect(payMeltQuote).not.toHaveBeenCalled()
    }
  )
  it("regular LNURL and bech32 addresses accept exact metadata binding", async () => {
    const {bech32} = await import("@scure/base")
    const address = bech32.encode(
      "lnurl",
      bech32.toWords(
        new TextEncoder().encode("https://payments.invalid/.well-known/lnurlp/recipient")
      ),
      2000
    )
    expect(await getLNURLInvoice(address, 21, "comment")).toBe(testInvoice(metadata))
  })
  it.each(["amount", "hash"])(
    "both donation types reject wrong %s without sending",
    async (mismatch) => {
      wrongAmount = mismatch === "amount"
      wrongHash = mismatch === "hash"
      const pay = vi.fn()
      await sendDonationZaps(
        [
          {recipient: mocks.profile.lud16, amount: 21},
          {recipient: nip19.npubEncode(event.pubkey), amount: 21},
        ],
        signer,
        event,
        pay
      )
      expect(pay).not.toHaveBeenCalled()
    }
  )
  it("both donation types can pay validated invoices", async () => {
    const pay = vi.fn()
    await sendDonationZaps(
      [
        {recipient: mocks.profile.lud16, amount: 21},
        {recipient: nip19.npubEncode(event.pubkey), amount: 21},
      ],
      signer,
      event,
      pay
    )
    expect(pay).toHaveBeenCalledTimes(2)
  })
  it.each(["amount", "hash"])(
    "actual modal handler rejects wrong %s before QR or background payment",
    async (mismatch) => {
      wrongAmount = mismatch === "amount"
      wrongHash = mismatch === "hash"
      const params = {
        event,
        profile: mocks.profile,
        zapAmount: "21",
        zapMessage: "hello",
        hasWallet: true,
        setNoAddress: vi.fn(),
        setErrorMessage: vi.fn(),
        setIsProcessing: vi.fn(),
        setBolt11Invoice: vi.fn(),
        setShowQRCode: vi.fn(),
        walletProviderSendPayment: vi.fn(),
        onClose: vi.fn(),
      }
      await useZapModalHandlers(
        params as unknown as Parameters<typeof useZapModalHandlers>[0]
      ).handleZap()
      expect(params.setErrorMessage).toHaveBeenLastCalledWith(
        expect.stringMatching(/Invoice/)
      )
      expect(params.setBolt11Invoice).not.toHaveBeenCalled()
      expect(params.setShowQRCode).not.toHaveBeenCalled()
      expect(params.walletProviderSendPayment).not.toHaveBeenCalled()
      expect(params.onClose).not.toHaveBeenCalled()
    }
  )
})

describe("authenticated receipts", () => {
  it("accepts the recipient service signer and rejects a different signed service", async () => {
    const fixture = testReceipt()
    receiptSigner = getPublicKey(fixture.service)
    const receipt = new AppEvent(undefined, fixture.receipt)
    expect((await parseZapReceipt(receipt))?.amount).toBe(21)
    const forged = finalizeEvent(fixture.receipt, generateSecretKey())
    expect(await parseZapReceipt(new AppEvent(undefined, forged))).toBeNull()
    expect(await getZapAmount(new AppEvent(undefined, forged))).toBe(0)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe(
      "https://payments.invalid/.well-known/lnurlp/recipient"
    )
  })
  it.each([{amount: 100000000}, {wrongHash: true}])(
    "rejects authenticated but unbound invoices %j",
    async (options) => {
      const fixture = testReceipt(options)
      receiptSigner = getPublicKey(fixture.service)
      expect(await parseZapReceipt(new AppEvent(undefined, fixture.receipt))).toBeNull()
      expect(fetch).not.toHaveBeenCalled()
    }
  )
  it("fails closed on unavailable endpoint and allows a later retry", async () => {
    const fixture = testReceipt()
    receiptSigner = getPublicKey(fixture.service)
    const receipt = new AppEvent(undefined, fixture.receipt)
    serverFailure = true
    expect(await parseZapReceipt(receipt)).toBeNull()
    serverFailure = false
    expect((await parseZapReceipt(receipt))?.amount).toBe(21)
  })
  it("modal ignores an untrusted receipt for its invoice and accepts the authenticated one", async () => {
    const fixture = testReceipt()
    receiptSigner = getPublicKey(fixture.service)
    const receipt = new AppEvent(undefined, fixture.receipt)
    const forged = new AppEvent(
      undefined,
      finalizeEvent(fixture.receipt, generateSecretKey())
    )
    const params = {
      event,
      bolt11Invoice: receipt.tagValue("bolt11"),
      zapAmount: "21",
      setZapped: vi.fn(),
      onClose: vi.fn(),
    }
    const stop = useZapModalHandlers(
      params as unknown as Parameters<typeof useZapModalHandlers>[0]
    ).fetchZapReceipt()
    await mocks.listener!(forged)
    expect(params.setZapped).not.toHaveBeenCalled()
    expect(mocks.stop).not.toHaveBeenCalled()
    await mocks.listener!(receipt)
    expect(params.setZapped).toHaveBeenCalledExactlyOnceWith(true)
    expect(params.onClose).toHaveBeenCalledOnce()
    stop?.()
    await mocks.listener!(receipt)
    expect(params.onClose).toHaveBeenCalledOnce()
  })

  it("counts each payment once and ignores async deliveries after stopping", async () => {
    const fixture = testReceipt()
    receiptSigner = getPublicKey(fixture.service)
    const receipt = new AppEvent(undefined, fixture.receipt)
    const changed = new AppEvent(
      undefined,
      finalizeEvent(
        {...fixture.receipt, created_at: fixture.receipt.created_at + 1},
        fixture.service
      )
    )
    const onAmount = vi.fn()
    const stop = watchZappedAmount(event, onAmount)
    await mocks.listener!(receipt)
    await mocks.listener!(changed)
    expect(onAmount).toHaveBeenCalledExactlyOnceWith(21)
    stop()
    await mocks.listener!(receipt)
    expect(onAmount).toHaveBeenCalledTimes(1)
  })
})
