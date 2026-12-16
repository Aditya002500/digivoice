import { expect, test } from "@playwright/test"
import { readFile } from "node:fs/promises"
import type { AppState } from "../lib/digivoice/types"

test("named voice checkout reviews the exact non-active cart and downloads its saved invoice", async ({ page }) => {
  await page.goto("/demo")
  const read = () => page.evaluate<AppState>(() => JSON.parse(localStorage.getItem("digivoice.public-demo.v1") ?? "null")?.state)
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

test("standalone voice download waits for approval and downloads only the exact saved invoice", async ({ page }) => {
  let plannerPosts = 0
  await page.route("**/api/digi-ai/plan", (route) => {
    if (route.request().method() === "POST") plannerPosts++
    return route.fulfill({ json: { configured: false } })
  })
  await page.goto("/demo")
  const read = () => page.evaluate<AppState>(() => JSON.parse(localStorage.getItem("digivoice.public-demo.v1") ?? "null")?.state)
  await expect.poll(async () => (await read())?.invoices?.length).toBeGreaterThan(0)
  const original = await read()
  const bill = original.invoices.at(-1)!
  const input = page.getByPlaceholder("Ask Digi — sales, stock, bills or commands")
  const review = page.getByRole("region", { name: "Voice action review" })
  const submit = async (command: string) => {
    await input.fill(command)
    await input.press("Enter")
  }
  let downloads = 0
  page.on("download", () => downloads++)

  await submit("Download invoice INV-999999999 as PDF")
  await expect(page.getByText("Could not find invoice INV-999999999.", { exact: true })).toBeVisible()
  await expect(review).toHaveCount(0)

  await submit("Download invoice " + bill.number.toLowerCase() + " as PDF")
  await expect(review).toContainText(bill.number.toLowerCase())
  expect(downloads).toBe(0)
  await review.getByRole("button", { name: "Cancel plan" }).click()
  await expect(review).toHaveCount(0)
  expect(downloads).toBe(0)

  await submit("Download invoice " + bill.number + " as PDF")
  await expect(review).toContainText(bill.number)
  const received = page.waitForEvent("download")
  await review.getByRole("button", { name: "Confirm plan" }).click()
  const download = await received
  expect(download.suggestedFilename()).toBe(bill.number + ".pdf")
  expect((await readFile(await download.path())).subarray(0, 5).toString()).toBe("%PDF-")
  expect(downloads).toBe(1)
  expect(plannerPosts).toBe(0)
  const after = await read()
  expect(after.invoices).toEqual(original.invoices)
  expect(after.payments).toEqual(original.payments)
  expect(after.activeOrderId).toBe(original.activeOrderId)
})

test("voice Gmail draft opens for the saved recipient without sending", async ({ page, context }) => {
  await context.route("https://mail.google.com/**", route =>
    route.fulfill({ contentType: "text/html", body: "<h1>Intercepted test draft</h1>" })
  )
  await page.goto("/demo")
  const read = () => page.evaluate<AppState>(() => JSON.parse(localStorage.getItem("digivoice.public-demo.v1") ?? "null")?.state)
  await expect.poll(async () => (await read())?.invoices?.length).toBeGreaterThan(0)
  const before = await read()
  const bill = before.invoices.find(i => i.customerEmail?.endsWith("@example.com"))!
  expect(bill).toBeTruthy()
  const input = page.getByPlaceholder("Ask Digi — sales, stock, bills or commands")
  await input.fill("Open a Gmail draft for invoice " + bill.number)
  await input.press("Enter")
  const review = page.getByRole("region", { name: "Voice action review" })
  await expect(review).toContainText(bill.number)
  expect(context.pages()).toHaveLength(1)
  const opened = page.waitForEvent("popup")
  await review.getByRole("button", { name: "Confirm plan" }).click()
  const draft = await opened
  await expect(draft.getByRole("heading", { name: "Intercepted test draft" })).toBeVisible()
  const args = new URL(draft.url()).searchParams
  expect(args.get("to")).toBe(bill.customerEmail)
  expect(args.get("su")).toContain(bill.number)
  await expect.poll(read).toEqual(before)
})
