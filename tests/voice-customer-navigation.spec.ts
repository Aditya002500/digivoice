import { expect, test, type Page } from "@playwright/test"
import type { AppState } from "../lib/digivoice/types"

const key = "digivoice.public-demo.v1"
const sameName = "QA Shared Buyer"
const firstPhone = "9100010042"
const secondPhone = "9200010042"
const uniqueName = "QA Unique Buyer"
const uniquePhone = "9300010077"
const firstBill = "INV-QA-CUSTOMER-111"
const secondBill = "INV-QA-CUSTOMER-222"
const uniqueBill = "INV-QA-CUSTOMER-333"

const state = (page: Page) =>
  page.evaluate<AppState | null, string>((storage) =>
    JSON.parse(localStorage.getItem(storage) ?? "null")?.state ?? null,
  key)
const digi = (page: Page) => page.getByRole("region", { name: "Digi" })
const detail = (page: Page) => page.getByRole("region", { name: "Customer detail" })
const message = (page: Page, text: string) =>
  page.getByRole("log", { name: "Conversation history" }).getByText(text, { exact: true })
const nav = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Main", exact: true }).getByRole("button", { name, exact: true })

async function setup(page: Page) {
  const unexpected: string[] = []
  await page.route("**/api/digi-ai/**", route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (req.method() === "POST") unexpected.push(path)
    return route.fulfill({ json: { configured: !path.endsWith("/transcribe") } })
  })
  page.on("request", request => {
    if (request.method() === "PUT" && new URL(request.url()).pathname === "/api/workspace")
      unexpected.push("/api/workspace")
  })
  await page.goto("/demo")
  await expect.poll(async () => (await state(page))?.invoices.length).toBeGreaterThan(0)
  await page.evaluate(({ storage, rows }) => {
    const saved = JSON.parse(localStorage.getItem(storage)!)
    const app = saved.state as AppState
    const template = app.invoices[0]
    app.invoices = rows.map((row, index) => ({
      ...template, id: "customer-nav-" + index, orderId: "customer-order-" + index,
      number: row.bill, customerName: row.name, customerPhone: row.phone,
      customerEmail: "qa-buyer-" + index + "@example.test",
    }))
    app.orders = []
    app.payments = []
    app.customers = []
    app.activeOrderId = ""
    localStorage.setItem(storage, JSON.stringify(saved))
  }, {
    storage: key,
    rows: [
      { bill: firstBill, name: sameName, phone: firstPhone },
      { bill: secondBill, name: sameName, phone: secondPhone },
      { bill: uniqueBill, name: uniqueName, phone: uniquePhone },
    ],
  })
  await page.reload()
  await expect(digi(page)).toBeVisible()
  await expect.poll(async () => (await state(page))?.invoices.map(row => row.number))
    .toEqual([firstBill, secondBill, uniqueBill])
  return () => expect(unexpected).toEqual([])
}

async function ask(page: Page, text: string) {
  const box = digi(page).getByPlaceholder("Ask Digi — sales, stock, bills or commands")
  await box.fill(text)
  await box.press("Enter")
}

async function run(page: Page, text: string) {
  await digi(page).getByRole("textbox", { name: "Editable transcript" }).fill(text)
  await digi(page).getByRole("button", { name: "Run command" }).click()
}

async function expectCustomer(page: Page, name: string, phone: string, bill: string) {
  await expect(nav(page, "Customers")).toHaveAttribute("aria-current", "page")
  await expect(detail(page).getByRole("heading", { name, exact: true })).toBeVisible()
  await expect(detail(page).getByText(phone, { exact: true })).toBeVisible()
  await expect(detail(page).getByText(bill, { exact: true })).toBeVisible()
}

test("Assistant refuses namesakes and opens the exact Customer 360 record by name or full phone", async ({ page }) => {
  const noRequests = await setup(page)
  const before = await state(page)

  await ask(page, "Open customer " + sameName)
  await expect(message(page, "More than one customer matches. Use the customer’s full phone number.")).toBeVisible()
  await expect(nav(page, "Dashboard")).toHaveAttribute("aria-current", "page")
  await expect(detail(page)).toHaveCount(0)

  await ask(page, "Open customer " + uniqueName.toLowerCase())
  await expect(message(page, "Opened customer " + uniqueName + ".")).toBeVisible()
  await expectCustomer(page, uniqueName, uniquePhone, uniqueBill)

  await ask(page, "Open customer phone +91 92000 10042")
  await expect(message(page, "Opened customer " + sameName + ".")).toBeVisible()
  await expectCustomer(page, sameName, secondPhone, secondBill)
  await expect(detail(page).getByText(firstPhone, { exact: true })).toHaveCount(0)
  await expect(detail(page).getByText(firstBill, { exact: true })).toHaveCount(0)

  await ask(page, "Open customer QA Unknown Buyer")
  await expect(message(page, "Could not find a customer matching that name or phone.")).toBeVisible()
  await expectCustomer(page, sameName, secondPhone, secondBill)
  await expect(page.getByRole("region", { name: "Voice action review" })).toHaveCount(0)
  await expect.poll(() => state(page)).toEqual(before)
  noRequests()
})

test("Commands keeps dictated Customer 360 navigation editable and refuses incomplete or missing phones", async ({ page }) => {
  const transcript = "Open customer phone 9100010042"
  await page.addInitScript((value) => {
    Object.assign(window, {
      SpeechRecognition: class {
        onresult?: (event: unknown) => void
        onend?: () => void
        start() {
          setTimeout(() => {
            this.onresult?.({ results: [Object.assign([{ transcript: value }], { isFinal: true })] })
            this.onend?.()
          }, 30)
        }
        abort() {}
      },
    })
  }, transcript)
  const noRequests = await setup(page)
  const before = await state(page)
  await page.getByRole("button", { name: "Mute spoken replies" }).click()
  await digi(page).getByRole("button", { name: "Commands", exact: true }).click()
  const mic = digi(page).getByRole("button", { name: "Record a shop command" })
  await expect(mic).toBeEnabled()
  await mic.click()
  await expect(digi(page).getByRole("textbox", { name: "Editable transcript" })).toHaveValue(transcript)
  await expect(nav(page, "Dashboard")).toHaveAttribute("aria-current", "page")
  await expect(detail(page)).toHaveCount(0)

  await digi(page).getByRole("button", { name: "Run command" }).click()
  await expect(message(page, "Opened customer " + sameName + ".")).toBeVisible()
  await expectCustomer(page, sameName, firstPhone, firstBill)
  await expect(detail(page).getByText(secondBill, { exact: true })).toHaveCount(0)

  await run(page, "Open customer phone 0077")
  await expect(message(page, "Use the customer's full 10-digit phone number, with or without +91.")).toBeVisible()
  await expectCustomer(page, sameName, firstPhone, firstBill)

  await run(page, "Open customer phone 9300019999")
  await expect(message(page, "Could not find a customer matching that name or phone.")).toBeVisible()
  await expectCustomer(page, sameName, firstPhone, firstBill)
  await expect.poll(() => state(page)).toEqual(before)
  noRequests()
})
