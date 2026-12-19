import { expect, test } from "@playwright/test"
import type { AppState } from "../lib/digivoice/types"

const transcript = "Add 2 kg Basmati Rice and 2 packets of Amul Taaza Milk to order ORD-1049"
test("dictate a named cart basket, review it, and use theme without editing the active cart", async ({ page }) => {
  await page.addInitScript(value => {
    Object.defineProperty(window, "SpeechRecognition", {
      value: class {
        onresult?: (e: unknown) => void
        onend?: () => void
        start() { setTimeout(() => { this.onresult?.({ results: [Object.assign([{ transcript: value }], { isFinal: true })] }); this.onend?.() }, 30) }
        abort() {}
      },
    })
  }, transcript)
  const outbound: string[] = []
  await page.route("**/api/digi-ai/**", route => {
    if (route.request().method() !== "GET") outbound.push(route.request().url())
    return route.fulfill({ json: { configured: false } })
  })
  await page.goto("/demo")
  const read = () => page.evaluate<AppState>(() => JSON.parse(localStorage.getItem("digivoice.public-demo.v1")!).state)
  const digi = page.getByRole("region", { name: "Digi" })
  const review = page.getByRole("region", { name: "Voice action review" })
  const history = page.getByRole("log", { name: "Conversation history" })
  const input = digi.getByPlaceholder("Ask Digi — sales, stock, bills or commands")
  await input.fill("Use dark theme")
  await input.press("Enter")
  await expect(page.locator("html")).toHaveClass(/dark/)
  await digi.getByRole("button", { name: "Commands", exact: true }).click()
  await digi.getByRole("button", { name: "Record a shop command" }).click()
  const command = digi.getByRole("textbox", { name: "Editable transcript" })
  await expect(command).toHaveValue(transcript)
  const before = await read()
  await expect(review).toHaveCount(0)
  const run = digi.getByRole("button", { name: "Run command" })
  await run.click()
  await expect(review).toContainText("ORD-1049")
  await expect(review).toContainText("Basmati Rice")
  await expect(review).toContainText("Amul Taaza Milk")
  expect((await read()).orders).toEqual(before.orders)
  await review.getByRole("button", { name: "Cancel plan" }).click()
  await expect(review).toHaveCount(0)
  expect((await read()).orders).toEqual(before.orders)
  await command.fill(transcript)
  await run.click()
  await expect(review).toContainText("ORD-1049")
  await command.fill("Actually, change Basmati Rice to 3 kg")
  await run.click()
  await expect(review).toContainText("Add 3 kg of Basmati Rice")
  expect((await read()).orders).toEqual(before.orders)
  await review.getByRole("button", { name: "Confirm plan" }).click()
  await expect.poll(async () => (await read()).orders.find(cart => cart.code === "ORD-1049")?.items.some(item => item.name === "Basmati Rice" && item.quantity === 3)).toBeTruthy()
  const after = await read()
  expect(after.activeOrderId).toBe(before.activeOrderId)
  expect(after.orders.filter(cart => cart.code !== "ORD-1049")).toEqual(before.orders.filter(cart => cart.code !== "ORD-1049"))
  expect(after.products).toEqual(before.products)
  await command.fill("Toggle theme")
  await run.click()
  await expect(page.locator("html")).toHaveClass(/light/)
  await expect(history.getByText("Theme set to light in this browser.")).toBeVisible()
  await page.reload()
  await expect(page.locator("html")).toHaveClass(/light/)
  expect((await read()).orders).toEqual(after.orders)
  expect(outbound).toEqual([])
})
