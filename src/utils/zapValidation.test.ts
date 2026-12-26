import {describe, expect, it} from "vitest"
import {finalizeEvent} from "nostr-tools"
import {testInvoice, testReceipt} from "./zapTestFixtures"
import {positiveMsats, readBoundZapReceipt, validateInvoice} from "./zapValidation"

describe("invoice authorization binding", () => {
  it("accepts the exact UTF-8 description and amount", () => {
    expect(validateInvoice(testInvoice("Hi 🌱"), 21000, "Hi 🌱").amountMsats).toBe(
      "21000"
    )
  })
  it.each([100000000, 20000, 0])("rejects returned amount %i", (amount) => {
    expect(() => validateInvoice(testInvoice("zap", amount), 21000, "zap")).toThrow()
  })
  it.each([NaN, Infinity, -1, 0, 0.1, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid intended amount %s",
    (amount) => {
      expect(() => positiveMsats(amount)).toThrow()
    }
  )
  it("rejects missing/wrong description hashes and malformed invoices", () => {
    for (const invoice of [
      testInvoice("wrong"),
      testInvoice("zap", 21000, false),
      "lnbc-invalid",
    ])
      expect(() => validateInvoice(invoice, 21000, "zap")).toThrow()
  })
  it("binds regular LNURL invoices to exact metadata, not comments or reserialized JSON", () => {
    const metadata = '[ ["text/plain", "donation"] ]'
    expect(() => validateInvoice(testInvoice(metadata), 21000, metadata)).not.toThrow()
    expect(() =>
      validateInvoice(testInvoice(metadata), 21000, JSON.stringify(JSON.parse(metadata)))
    ).toThrow()
  })
})

describe("receipt and signed request binding", () => {
  it("accepts a signed request bound to the invoice and matching recipient/target", () => {
    const {receipt, request} = testReceipt()
    expect(readBoundZapReceipt(receipt).request.pubkey).toBe(request.pubkey)
  })
  it.each([{amount: 100000000}, {wrongHash: true}])(
    "rejects invoice mismatch %j",
    (options) => {
      expect(() => readBoundZapReceipt(testReceipt(options).receipt)).toThrow()
    }
  )
  it.each(["p", "e", "P"])("rejects re-signed receipt with mismatched %s", (tag) => {
    const {receipt, service} = testReceipt()
    const changed = finalizeEvent(
      {
        ...receipt,
        tags: receipt.tags.map((t) => (t[0] === tag ? [tag, "f".repeat(64)] : t)),
      },
      service
    )
    expect(() => readBoundZapReceipt(changed)).toThrow()
  })
  it("rejects tampered request signatures, unsigned receipts and duplicate tags", () => {
    const {receipt, service} = testReceipt()
    const request = JSON.parse(receipt.tags.find((t) => t[0] === "description")![1])
    request.content = "changed"
    const description = JSON.stringify(request)
    const changed = finalizeEvent(
      {
        ...receipt,
        tags: receipt.tags.map((t) =>
          t[0] === "description"
            ? [t[0], description]
            : t[0] === "bolt11"
              ? [t[0], testInvoice(description)]
              : t
        ),
      },
      service
    )
    expect(() => readBoundZapReceipt(changed)).toThrow()
    expect(() => readBoundZapReceipt({...receipt, sig: "0".repeat(128)})).toThrow()
    expect(() =>
      readBoundZapReceipt(
        finalizeEvent(
          {...receipt, tags: [...receipt.tags, ["p", receipt.tags[0][1]]]},
          service
        )
      )
    ).toThrow()
  })
})
