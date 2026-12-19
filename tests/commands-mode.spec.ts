import { expect, test } from "@playwright/test"
import type { AppState } from "../lib/digivoice/types"

test("Commands reviews dictated audio as editable text before mutating the shared cart", async ({ page }) => {
  let remoteAnswers = 0
  await page.route("**/api/digi-ai/ask", (route) => {
    if (route.request().method() === "POST") remoteAnswers++
    return route.fulfill({ json: { configured: true } })
  })
  await page.route("**/api/digi-ai/transcribe", (route) =>
    route.fulfill({ json: { configured: false } })
  )
  await page.addInitScript(() => {
    Object.assign(window, {
      SpeechRecognition: class {
        onresult?: (result: unknown) => void
        onend?: () => void
        start() {
          setTimeout(() => {
            this.onresult?.({ results: [Object.assign([{ transcript: "add 9 kg rice" }], { isFinal: true })] })
            this.onend?.()
          }, 30)
        }
        abort() {}
      },
    })
  })
  await page.goto("/demo")
  await page.getByRole("button", { name: "Mute spoken replies" }).click()
  const region = page.getByRole("region", { name: "Digi" })
  await expect(region.getByRole("button", { name: "Assistant", exact: true }))
    .toHaveAttribute("aria-pressed", "true")
  await region.getByRole("button", { name: "Commands", exact: true }).click()
  const draft = region.getByRole("textbox", { name: "Editable transcript" })
  const run = region.getByRole("button", { name: "Run command" })
  const state = () => page.evaluate<AppState>(() =>
    JSON.parse(localStorage.getItem("digivoice.public-demo.v1")!).state
  )
  const getCart = async () => (await state()).orders.find((o) => o.customerName === "Disha")
  await draft.fill("new order for Disha")
  await run.click()
  await expect.poll(async () => (await getCart())?.items.length).toBe(0)
  const mic = region.getByRole("button", { name: "Record a shop command" })
  await expect(mic).toBeEnabled()
  await mic.click()
  await expect(draft).toHaveValue("add 9 kg rice")
  expect((await getCart())?.items).toHaveLength(0)
  await draft.fill("add 2 kg rice")
  await run.click()
  await expect.poll(async () => (await getCart())?.items[0]?.quantity).toBe(2)
  await expect(mic).toBeEnabled()
  await draft.fill("add another 500 grams")
  await run.click()
  await expect.poll(async () => (await getCart())?.items[0]?.quantity).toBe(2.5)
  await expect(mic).toBeEnabled()
  await draft.fill("explain an interstellar science fiction plot")
  await run.click()
  await expect(mic).toBeEnabled()
  expect(remoteAnswers).toBe(0)
  expect((await getCart())?.items[0]?.quantity).toBe(2.5)
  await page.reload()
  await expect(region.getByRole("button", { name: "Commands", exact: true })).toBeVisible()
  expect((await getCart())?.items[0]?.quantity).toBe(2.5)
})

test("voice navigation opens Commands and spoken preference survives reload", async ({ page }) => {
  await page.goto("/demo")
  const region = page.getByRole("region", { name: "Digi" })
  const ask = region.getByPlaceholder("Ask Digi — sales, stock, bills or commands")
  await ask.fill("Switch to commands")
  await ask.press("Enter")
  await expect(region.getByRole("button", { name: "Commands", exact: true }))
    .toHaveAttribute("aria-pressed", "true")
  const draft = region.getByRole("textbox", { name: "Editable transcript" })
  await draft.fill("Disable spoken responses")
  await region.getByRole("button", { name: "Run command" }).click()
  await expect(region.getByRole("button", { name: "Unmute spoken replies" })).toBeVisible()
  await page.reload()
  await expect(region.getByRole("button", { name: "Unmute spoken replies" })).toBeVisible()
  await expect(region.getByRole("button", { name: "Assistant", exact: true }))
    .toHaveAttribute("aria-pressed", "true")
})
