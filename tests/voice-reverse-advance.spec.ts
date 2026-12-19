import { expect, test, type Page } from "@playwright/test"
import { formatINR } from "../lib/digivoice/billing"
import type { AppState } from "../lib/digivoice/types"

const key = "digivoice.public-demo.v1"
const phone = "9100010042"
const otherPhone = "9200010042"
const name = "QA Advance Namesake"
const target = "INV-QA-ADV-000"
const otherOrder = "INV-QA-ADV-001"
const namesake = "INV-QA-ADV-002"
const request = (invoice = target) => `Reverse advance application on invoice ${invoice}`
const applicationId = "aac155ac-03e4-49d7-b0f7-94c888069370"

type Workspace = AppState & {
  customerAdvanceReversals?: Array<{ id: string; applicationId: string; createdAt: string }>
  customerAdvanceApplications?: Array<{ id: string; invoiceId: string; phone: string; customerName: string; amountPaise: number; createdAt: string }>
}
const read = (page: Page) =>
  page.evaluate<Workspace | null, string>(storage =>
    JSON.parse(localStorage.getItem(storage) ?? "null")?.state ?? null, key)
const digi = (page: Page) => page.getByRole("region", { name: "Digi" })
const review = (page: Page) => page.getByRole("region", { name: "Voice action review" })
const history = (page: Page) => page.getByRole("log", { name: "Conversation history" })
const detail = (page: Page) => page.getByRole("region", { name: "Customer detail" })

async function ask(page: Page, text: string) {
  const input = digi(page).getByPlaceholder("Ask Digi — sales, stock, bills or commands")
  await input.fill(text)
  await input.press("Enter")
}

async function run(page: Page, text: string) {
  await digi(page).getByRole("textbox", { name: "Editable transcript" }).fill(text)
  await digi(page).getByRole("button", { name: "Run command" }).click()
}

async function seed(page: Page) {
  const unexpected: string[] = []
  await page.route("**/api/digi-ai/**", route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() === "POST") unexpected.push(path)
    return route.fulfill({ json: { configured: !path.endsWith("/transcribe") } })
  })
  page.on("request", req => {
    const url = new URL(req.url())
    if (/^(?:POST|PUT|PATCH|DELETE)$/u.test(req.method()) &&
        (!/^(127\.0\.0\.1|localhost)$/u.test(url.hostname) ||
          (url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/digi-ai/"))))
      unexpected.push(url.pathname)
  })
  page.on("popup", () => unexpected.push("popup"))
  await page.goto("/demo")
  await expect.poll(async () => (await read(page))?.invoices.length).toBeGreaterThan(0)
  await page.evaluate(({ key, name, phone, otherPhone, applicationId }) => {
    const saved = JSON.parse(localStorage.getItem(key)!)
    const state = saved.state as Workspace
    const invoice = state.invoices.find(row => row.totalPaise > 30000) ?? state.invoices[0]
    const order = state.orders.find(row => row.id === invoice.orderId)!
    state.invoices = [phone, phone, otherPhone].map((number, index) => ({
      ...invoice,
      id: "qa-advance-sale-" + index,
      orderId: "qa-advance-order-" + index,
      number: "INV-QA-ADV-00" + index,
      customerName: name,
      customerPhone: number,
      credits: [],
    }))
    state.customers = [phone, otherPhone].map(phone => ({ phone, name }))
    state.orders = state.invoices.map((bill, index) => ({
      ...order, id: bill.orderId, invoiceId: bill.id, status: "FINALIZED",
      code: "ORD-QA-ADV-" + index, customerName: name, customerPhone: bill.customerPhone,
    }))
    state.activeOrderId = ""
    state.payments = []
    state.customerAdvances = [{
      id: "b270a303-50fc-4827-8209-4357320bb92c", phone, customerName: name,
      amountPaise: 50025, method: "upi", reference: "QA-DEPOSIT-001",
      createdAt: new Date().toISOString(), receiptConfirmed: true,
    }]
    state.customerAdvanceApplications = [{ id: applicationId, invoiceId: state.invoices[0].id,
      phone, customerName: name, amountPaise: 10025, createdAt: state.customerAdvances[0].createdAt }]
    state.customerAdvanceReversals = []
    localStorage.setItem(key, JSON.stringify(saved))
  }, { key, name, phone, otherPhone, applicationId })
  await page.reload()
  await expect(digi(page)).toBeVisible()
  await expect.poll(async () => (await read(page))?.invoices.map(row => row.number))
    .toEqual([target, otherOrder, namesake])
  await digi(page).getByRole("button", { name: "Mute spoken replies" }).click()
  return () => expect(unexpected).toEqual([])
}

test("Assistant reverses one exact recorded application once and restores balances without a payment", async ({ page }) => {
  const noOutbound = await seed(page)
  const before = (await read(page))!
  await ask(page, request())
  await expect(review(page).getByText("Review advance reversal", { exact: true })).toBeVisible()
  await expect(review(page)).toContainText(target)
  await expect(review(page)).toContainText(/₹\s*100\.25/u)
  await expect(review(page).getByRole("checkbox")).toHaveCount(0)
  expect(await read(page)).toEqual(before)
  await review(page).getByRole("button", { name: "Confirm plan" }).evaluate(button => {
    if (!(button instanceof HTMLButtonElement)) throw Error("Expected confirm button")
    button.click()
    button.click()
  })
  await expect(review(page)).toHaveCount(0)
  await expect.poll(async () => (await read(page))?.customerAdvanceReversals?.length).toBe(1)
  const saved = (await read(page))!
  expect(saved.customerAdvanceReversals?.[0]).toMatchObject({ applicationId, id: expect.any(String), createdAt: expect.any(String) })
  for (const field of ["customerAdvances", "customerAdvanceApplications", "invoices", "orders", "payments", "products", "closings", "dailySales"] as const)
    expect(saved[field], field).toEqual(before[field])

  await page.reload()
  await expect(digi(page)).toBeVisible()
  await expect.poll(async () => (await read(page))?.customerAdvanceReversals).toEqual(saved.customerAdvanceReversals)
  await ask(page, "Open customer phone " + phone)
  await expect(detail(page).getByText(phone, { exact: true })).toBeVisible()
  await expect(detail(page).getByText("Available recorded advance", { exact: true }).locator("..")).toContainText(formatINR(50025))
  const total = before.invoices[0].totalPaise + before.invoices[1].totalPaise
  await expect(detail(page).getByText("Outstanding", { exact: true }).locator("..")).toContainText(formatINR(total))
  await ask(page, request())
  await expect(history(page).getByText(/no .*application|already reversed|nothing .*reverse/i).last()).toBeVisible()
  await expect(review(page)).toHaveCount(0)
  expect((await read(page))?.customerAdvanceReversals).toEqual(saved.customerAdvanceReversals)
  noOutbound()
})

test("Commands keeps a dictated reversal editable, can cancel it, and leaves decoy invoices alone", async ({ page }) => {
  const text = request()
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
  }, text)
  const noOutbound = await seed(page)
  const before = await read(page)
  await digi(page).getByRole("button", { name: "Commands", exact: true }).click()
  await digi(page).getByRole("button", { name: "Record a shop command" }).click()
  await expect(digi(page).getByRole("textbox", { name: "Editable transcript" })).toHaveValue(text)
  await expect(review(page)).toHaveCount(0)
  await run(page, text)
  await expect(review(page)).toContainText(target)
  await review(page).getByRole("button", { name: "Cancel plan" }).click()
  await expect(review(page)).toHaveCount(0)
  await expect.poll(() => read(page)).toEqual(before)
  await run(page, request(otherOrder))
  await expect(history(page).getByText(/no .*application|nothing .*reverse/i).last()).toBeVisible()
  await expect(review(page)).toHaveCount(0)
  await run(page, request(namesake))
  await expect(history(page).getByText(/no .*application|nothing .*reverse/i).last()).toBeVisible()
  await expect(review(page)).toHaveCount(0)
  await expect.poll(() => read(page)).toEqual(before)
  noOutbound()
})

