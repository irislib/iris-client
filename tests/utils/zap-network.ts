import type {Page} from "@playwright/test"

/** Synthetic payment metadata only; no external HTTP or WebSocket traffic. */
export async function mockZapNetwork(page: Page, service: string) {
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === "127.0.0.1" || url.hostname === "localhost")
      return route.continue()
    if (
      url.hostname === "payments.invalid" &&
      url.pathname === "/.well-known/lnurlp/recipient"
    )
      return route.fulfill({json: {allowsNostr: true, nostrPubkey: service}})
    return route.abort()
  })
  await page.routeWebSocket(/.*/, (socket) => {
    const url = new URL(socket.url())
    if (url.hostname === "127.0.0.1" || url.hostname === "localhost")
      socket.connectToServer()
    else socket.close()
  })
}
