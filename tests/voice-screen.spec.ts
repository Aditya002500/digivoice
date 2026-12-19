import { expect, test, type Page } from "@playwright/test"

async function ask(page: Page, text: string) {
  const field = page.getByRole("region", { name: "Digi" }).getByPlaceholder("Ask Digi — sales, stock, bills or commands")
  await field.fill(text)
  await field.press("Enter")
}
async function run(page: Page, text: string) {
  const digi = page.getByRole("region", { name: "Digi" })
  await digi.getByRole("textbox", { name: "Editable transcript" }).fill(text)
  await digi.getByRole("button", { name: "Run command" }).click()
}

test("Assistant and Commands actually select tabs and filters without shop writes or model calls", async ({ page }) => {
  const unexpected: string[] = []
  await page.route("**/api/digi-ai/**", route => {
    if (route.request().method() !== "GET") unexpected.push(route.request().url())
    return route.fulfill({ json: { configured: false } })
  })
  await page.goto("/demo")
  const digi = page.getByRole("region", { name: "Digi" })
  const history = page.getByRole("log", { name: "Conversation history" })
  await expect(digi).toBeVisible()
  await ask(page, "Open Ready tab in queue")
  await expect(page.getByRole("tab", { name: /^Ready/ })).toHaveAttribute("aria-selected", "true")
  await expect(history).toContainText("Showing Order queue · Ready.")
  await ask(page, "Show unsent invoices")
  await expect(page.getByRole("button", { name: /^No email record/ })).toHaveAttribute("aria-pressed", "true")
  await expect(history).toContainText("Showing Invoices · No email record.")
  await digi.getByRole("button", { name: "Commands", exact: true }).click()
  await run(page, "Show repeat buyers")
  await expect(page.getByRole("combobox", { name: "Filter customers" })).toHaveValue("repeat")
  await expect(history).toContainText("Showing Customer 360 · Repeat buyers.")
  await run(page, "Open insights this month tab")
  await expect(page.getByRole("button", { name: "This month", exact: true })).toHaveAttribute("aria-pressed", "true")
  await expect(history).toContainText("Showing Insights · This month.")
  await run(page, "What can I say?")
  await expect(history.getByText("Download sales CSV for today", { exact: true })).toBeVisible()
  await run(page, "Show unknown category")
  await expect(history).toContainText("Name one exact category shown in Catalogue.")
  await expect(page.getByRole("button", { name: "This month", exact: true })).toHaveAttribute("aria-pressed", "true")
  await expect(page.getByRole("region", { name: "Voice action review" })).toHaveCount(0)
  expect(unexpected).toEqual([])
})
