import { expect, test } from "@playwright/test"
import type { AppState } from "../lib/digivoice/types"

test("named voice checkout reviews the exact non-active cart and downloads its saved invoice", async ({ page }) => {
  await page.goto("/demo")
  const read = () => page.evaluate<AppState>(() => JSON.parse(localStorage.getItem("digivoice.public-demo.v1")!).state)
  await expect.poll(async () => (await read())?.activeOrderId).toBeTruthy()
  const original = await read()
  const cart = original.orders.find(o => o.customerName === "Sunita Devi")!
  expect(original.activeOrderId).not.toBe(cart.id)
  const input = page.getByPlaceholder("Ask Digi — sales, stock, bills or commands")
  await input.fill(`Checkout order ${cart.code} and download the invoice`)
  await input.press("Enter")
  const review = page.getByRole("region", { name: "Voice action review" })
  await expect(review).toContainText(cart.code)
  expect((await read()).invoices.some(i => i.orderId === cart.id)).toBe(false)
  const download = page.waitForEvent("download")
  await review.getByRole("button", { name: "Confirm plan" }).click()
  await expect.poll(async () => (await read()).invoices.filter(i => i.orderId === cart.id).length).toBe(1)
  expect((await download).suggestedFilename()).toMatch(/^INV-.*\.pdf$/i)
  const saved = await read()
  expect(saved.activeOrderId).toBe(original.activeOrderId)
  expect(saved.invoices.find(i => i.orderId === cart.id)?.customerName).toBe("Sunita Devi")
})
