import {expect, test} from "@playwright/test"
import {testInvoice} from "../src/utils/zapTestFixtures"
import {mockZapNetwork} from "./utils/zap-network"
import {usingBuiltDist} from "./utils/built-dist"

test.skip(usingBuiltDist, "offline payment harness imports the source component")

test("Cashu address payment rejects mismatches before creating or paying a quote", async ({
  page,
}) => {
  await mockZapNetwork(page, "a".repeat(64))
  const metadata = '[["text/plain","Synthetic payment"]]'
  let amount = 100000000
  let description = metadata
  await page.route("https://payments.invalid/**", (route) =>
    route.fulfill({
      json: route.request().url().includes("/.well-known/")
        ? {callback: "https://payments.invalid/invoice", metadata}
        : {pr: testInvoice(description, amount)},
    })
  )
  await page.addInitScript(() => {
    window.__HTREE_SERVER_URL__ = "http://127.0.0.1:7777"
  })
  await page.goto("/")
  await page.evaluate(async () => {
    const {default: React} = await import("/node_modules/.vite/deps/react.js")
    const {default: ReactDOM} =
      await import("/node_modules/.vite/deps/react-dom_client.js")
    const {default: SendLightningMode} =
      await import("/src/pages/wallet/cashu/SendLightningMode.tsx")
    const harness = document.createElement("div")
    harness.id = "payment-harness"
    harness.style.cssText =
      "position:fixed;inset:0;z-index:99999;background:black;overflow:auto;padding:20px"
    document.body.appendChild(harness)
    const calls = {quotes: 0, payments: 0, success: 0}
    Object.assign(window, {paymentCalls: calls})
    const manager = {
      quotes: {
        createMeltQuote: async () => {
          calls.quotes++
          return {quote: "offline-quote"}
        },
        payMeltQuote: async () => {
          calls.payments++
          return {state: "PAID"}
        },
      },
    }
    ReactDOM.createRoot(harness).render(
      React.createElement(SendLightningMode, {
        manager,
        mintUrl: "https://mint.invalid",
        balance: 1000000,
        onSuccess: () => {
          calls.success++
        },
        onClose: () => {},
      })
    )
  })
  const form = page.locator("#payment-harness")
  await form.locator("textarea").fill("recipient@payments.invalid")
  await form.locator('input[type="number"]').fill("21")
  const send = form.locator('button[type="submit"]')
  for (const mismatch of ["amount", "description"]) {
    if (mismatch === "description") {
      amount = 21000
      description = "wrong"
    }
    await send.click()
    await expect(
      form.getByText(new RegExp(`Invoice ${mismatch} does not match`))
    ).toBeVisible()
    expect(await page.evaluate(() => (window as any).paymentCalls)).toEqual({
      quotes: 0,
      payments: 0,
      success: 0,
    })
  }
  description = metadata
  await send.click()
  await expect
    .poll(() => page.evaluate(() => (window as any).paymentCalls))
    .toEqual({quotes: 1, payments: 1, success: 1})
})
