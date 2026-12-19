import { readFile } from "node:fs/promises"
import { expect, test } from "@playwright/test"
import type { AppState } from "../lib/digivoice/types"

test("Commands prepares a local, period-scoped invoice summary for review before writing CSV bytes", async ({ page }) => {
  const key = "digivoice.public-demo.v1"
  const requests: string[] = []
  await page.route("**/api/digi-ai/**", route => {
    if (route.request().method() !== "GET") requests.push(route.request().url())
    return route.fulfill({ json: { configured: false } })
  })
  let downloads = 0
  page.on("download", () => { downloads++ })
  const read = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null")?.state as AppState | undefined, key)
  await page.clock.setFixedTime(new Date("2026-12-16T18:40:00.000Z"))
  await page.goto("/demo")
  await expect.poll(async () => (await read())?.invoices.length).toBeGreaterThan(0)
  await page.evaluate((key) => {
    const workspace = JSON.parse(localStorage.getItem(key)!)
    const rows = workspace.state.invoices
    workspace.state.invoices = [
      { ...rows[0], createdAt: "2026-12-16T18:29:59.000Z", totalPaise: 56800, credits: [] },
      { ...rows[1], createdAt: "2026-12-16T18:30:00.000Z", totalPaise: 14564,
        customerName: "SECRET-NAME", number: "SECRET-NUMBER",
        customerEmail: "private@example.test", credits: [] },
    ]
    localStorage.setItem(key, JSON.stringify(workspace))
  }, key)
  await page.reload()
  await expect.poll(async () => (await read())?.invoices.length).toBe(2)
  const before = await read()
  const digi = page.getByRole("region", { name: "Digi" })
  const review = page.getByRole("region", { name: "Voice action review" })
  await digi.getByRole("button", { name: "Commands", exact: true }).click()
  const command = digi.getByRole("textbox", { name: "Editable transcript" })
  await command.fill("Download invoice summary CSV for today")
  await digi.getByRole("button", { name: "Run command" }).click()
  await expect(review).toContainText(/Invoice Summary CSV.*1 invoices.*not receipts.*local download only/i)
  expect(downloads).toBe(0)
  const downloaded = page.waitForEvent("download")
  await review.getByRole("button", { name: "Confirm plan" }).click()
  const file = await downloaded
  expect(file.suggestedFilename()).toBe("invoice-summary-today.csv")
  expect(await readFile((await file.path())!, "utf8")).toBe(
    "invoice_issue_period,reviewed_ist_date,invoice_count,issued_total_paise,recorded_credits_paise,net_billed_paise\r\ntoday,2026-12-17,1,14564,0,14564\r\n"
  )
  expect(downloads).toBe(1)
  expect(requests).toEqual([])
  expect(await read()).toEqual(before)
})
