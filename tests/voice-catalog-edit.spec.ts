import { expect, test } from "@playwright/test"
import type { AppState } from "../lib/digivoice/types"

test("review exact catalogue edits in Assistant and Commands without a model", async ({ page }) => {
  const outbound: string[] = []
  await page.route("**/api/digi-ai/**", route => {
    if (route.request().method() !== "GET") outbound.push(route.request().url())
    // Keep the planner nominally available so the assertions prove local routing.
    return route.fulfill({ json: { configured: true } })
  })
  await page.goto("/demo")
  const get = () => page.evaluate<AppState>(() =>
    JSON.parse(localStorage.getItem("digivoice.public-demo.v1")!).state)
  const panel = page.getByRole("region", { name: "Digi" })
  const review = page.getByRole("region", { name: "Voice action review" })
  const history = page.getByRole("log", { name: "Conversation history" })
  await expect(panel).toBeVisible()
  await expect.poll(async () => (await get()).products.find(p => p.name === "Basmati Rice")?.id).toBeTruthy()
  const before = await get()
  const input = panel.getByPlaceholder("Ask Digi — sales, stock, bills or commands")
  await input.fill("Set price of Basmati Rice to ₹125.40 per kg")
  await input.press("Enter")
  await expect(review).toContainText("Basmati Rice")
  await expect(review).toContainText(/125\.40/)
  expect((await get()).products).toEqual(before.products)
  await review.getByRole("button", { name: "Cancel plan" }).click()
  await expect(review).toHaveCount(0)
  expect((await get()).products).toEqual(before.products)

  await panel.getByRole("button", { name: "Commands", exact: true }).click()
  const command = panel.getByRole("textbox", { name: "Editable transcript" })
  const run = panel.getByRole("button", { name: "Run command" })
  await command.fill("Set category of Basmatee Ricce to Organic Grains")
  await run.click()
  await expect(history.getByText(/No exact catalogue product matched/)).toBeVisible()
  await expect(review).toHaveCount(0)
  await command.fill("Set category of Basmati Rice to Organic Grains")
  await run.click()
  await expect(review).toContainText("Organic Grains")
  await review.getByRole("button", { name: "Confirm plan" }).click()
  await expect.poll(async () => (await get()).products.find(p => p.name === "Basmati Rice")?.category).toBe("Organic Grains")

  const after = await get()
  expect(after.orders).toEqual(before.orders)
  expect(after.invoices).toEqual(before.invoices)
  expect(after.products.filter(p => p.name !== "Basmati Rice"))
    .toEqual(before.products.filter(p => p.name !== "Basmati Rice"))
  expect(outbound).toEqual([])
})
