import {test, expect, type Page} from "@playwright/test"
import {generateSecretKey, getPublicKey, nip19} from "nostr-tools"

const SECRET_KEY_NAME_ERROR =
  "Enter a public name, not a secret key. Use Sign in instead."

async function openCreateProfileDialog(page: Page) {
  await page.goto("/")
  await page.getByRole("button", {name: "Create profile", exact: true}).first().click()
  const dialog = page.getByRole("dialog")
  await expect(
    dialog.getByRole("heading", {name: "Create profile", exact: true})
  ).toBeVisible()
  return dialog
}

test("user can create a profile without a name", async ({page}) => {
  const dialog = await openCreateProfileDialog(page)
  await dialog.getByRole("button", {name: "Create profile", exact: true}).click()

  await expect(dialog).not.toBeVisible()
  await expect(page.locator("#main-content").getByTestId("new-post-button")).toBeVisible()
})

test("rejects secret keys in Create profile name field without autologin or pre-filling Sign in", async ({
  page,
}) => {
  const sk = generateSecretKey()
  const nsec = nip19.nsecEncode(sk)
  const hexKey = Buffer.from(sk).toString("hex")
  const ncryptsec = `ncryptsec1${"q".repeat(58)}`

  const dialog = await openCreateProfileDialog(page)
  const nameInput = dialog.getByPlaceholder("What's your name?")

  // 1. Pasting an nsec1 key must be prevented, cleared, and rejected with an alert.
  const pasteDefaultPrevented = await nameInput.evaluate((el, text) => {
    const dt = new DataTransfer()
    dt.setData("text/plain", text)
    const event = new ClipboardEvent("paste", {
      clipboardData: dt,
      bubbles: true,
      cancelable: true,
    })
    el.dispatchEvent(event)
    return event.defaultPrevented
  }, nsec)
  expect(pasteDefaultPrevented).toBe(true)
  await expect(nameInput).toHaveValue("")
  await expect(dialog.getByRole("alert")).toHaveText(SECRET_KEY_NAME_ERROR)

  // Typing a normal name clears the alert.
  await nameInput.fill("Alice")
  await expect(dialog.getByRole("alert")).toHaveCount(0)

  // 2. Filling an ncryptsec1 key must clear input and show the error.
  await nameInput.fill(ncryptsec)
  await expect(nameInput).toHaveValue("")
  await expect(dialog.getByRole("alert")).toHaveText(SECRET_KEY_NAME_ERROR)

  // 3. Filling a 64-char hex secret key must clear input and show the error.
  await nameInput.fill(hexKey)
  await expect(nameInput).toHaveValue("")
  await expect(dialog.getByRole("alert")).toHaveText(SECRET_KEY_NAME_ERROR)

  // Must remain on Create profile and NOT auto-login.
  await expect(
    dialog.getByRole("heading", {name: "Create profile", exact: true})
  ).toBeVisible()
  const storedPubkey = await page.evaluate(
    () => JSON.parse(localStorage.getItem("user-storage") || "{}").state?.publicKey || ""
  )
  expect(storedPubkey).toBe("")

  // Switching to Sign in must NEVER pre-fill the key input.
  await dialog.getByRole("button", {name: "Already have a profile?", exact: true}).click()
  await expect(dialog.getByRole("heading", {name: "Sign in", exact: true})).toBeVisible()
  await expect(dialog.getByPlaceholder("Paste secret or public key")).toHaveValue("")
})

test("footer switch links are real buttons targeting the same views as switch buttons", async ({
  page,
}) => {
  const dialog = await openCreateProfileDialog(page)

  // "Already have a profile?" -> Sign in
  await dialog.getByRole("button", {name: "Already have a profile?", exact: true}).click()
  await expect(dialog.getByRole("heading", {name: "Sign in", exact: true})).toBeVisible()

  // "Don't have a profile?" -> Create profile
  await dialog.getByRole("button", {name: "Don't have a profile?", exact: true}).click()
  await expect(
    dialog.getByRole("heading", {name: "Create profile", exact: true})
  ).toBeVisible()

  // "Sign in" button -> Sign in
  await dialog.getByRole("button", {name: "Sign in", exact: true}).click()
  await expect(dialog.getByRole("heading", {name: "Sign in", exact: true})).toBeVisible()

  // "Create profile" button -> Create profile
  await dialog.getByRole("button", {name: "Create profile", exact: true}).click()
  await expect(
    dialog.getByRole("heading", {name: "Create profile", exact: true})
  ).toBeVisible()
})

test("Sign in password input handles invalid checksum safely and logs in immediately on nostr:nsec and hex keys", async ({
  page,
}) => {
  const sk = generateSecretKey()
  const expectedPubkey = getPublicKey(sk)
  const validNsec = nip19.nsecEncode(sk)
  const invalidChecksumNsec =
    validNsec.slice(0, -1) + (validNsec.endsWith("q") ? "p" : "q")
  const hexKey = Buffer.from(sk).toString("hex")

  const dialog = await openCreateProfileDialog(page)
  await dialog.getByRole("button", {name: "Already have a profile?", exact: true}).click()
  await expect(dialog.getByRole("heading", {name: "Sign in", exact: true})).toBeVisible()

  const keyInput = dialog.getByPlaceholder("Paste secret or public key")
  await expect(keyInput).toHaveAttribute("type", "password")

  // Invalid checksum must not auto-login and pressing Enter must show an error without echoing the secret.
  await keyInput.fill(invalidChecksumNsec)
  await expect(dialog.getByRole("heading", {name: "Sign in", exact: true})).toBeVisible()
  await expect(dialog.getByRole("alert")).toHaveCount(0)
  await keyInput.press("Enter")
  const alert = dialog.getByRole("alert")
  await expect(alert).toBeVisible()
  const alertText = (await alert.textContent()) ?? ""
  expect(alertText).not.toContain("nsec1")
  expect(alertText).not.toContain(invalidChecksumNsec.slice(5, 16))

  // Valid nostr:nsec logs in immediately without submitting.
  await keyInput.fill(`nostr:${validNsec}`)
  await expect(dialog).not.toBeVisible()
  await expect(page.locator("#main-content").getByTestId("new-post-button")).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem("user-storage") || "{}").state?.publicKey
      )
    )
    .toBe(expectedPubkey)

  // Valid 64-char hex secret key also logs in immediately without submitting.
  await page.evaluate(() => localStorage.clear())
  const dialog2 = await openCreateProfileDialog(page)
  await dialog2.getByRole("button", {name: "Sign in", exact: true}).click()
  const keyInput2 = dialog2.getByPlaceholder("Paste secret or public key")
  await keyInput2.fill(hexKey)
  await expect(dialog2).not.toBeVisible()
  await expect(page.locator("#main-content").getByTestId("new-post-button")).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem("user-storage") || "{}").state?.publicKey
      )
    )
    .toBe(expectedPubkey)
})
