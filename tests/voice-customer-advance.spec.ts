import { expect, test, type Page } from "@playwright/test"
import { invoiceDues } from "../lib/digivoice/billing"
import type { AppState } from "../lib/digivoice/types"

const key = "digivoice.public-demo.v1"
const phone = "9100010042"
const otherPhone = "9200010042"
const name = "QA Advance Namesake"
const ref = "ADV-001"
const amountPaise = 50025
const acknowledgement = "I already received this payment outside DigiVoice"
const request = (target = phone, reference = ref) =>
  "Record advance of ₹500.25 for customer phone " + target + " via upi reference " + reference

type Workspace = AppState & {
  customerAdvances?: Array<{ amountPaise: number; phone: string; reference: string }>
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
  await page.evaluate(({ key, name, phone, otherPhone }) => {
    const saved = JSON.parse(localStorage.getItem(key)!)
    const state = saved.state as Workspace
    const invoice = state.invoices[0]
    state.invoices = [phone, otherPhone].map((number, index) => ({
      ...invoice,
      id: "qa-advance-sale-" + index,
      orderId: "qa-advance-order-" + index,
      number: "INV-QA-ADV-00" + index,
      customerName: name,
      customerPhone: number,
      credits: [],
    }))
    state.customers = [phone, otherPhone].map(phone => ({ phone, name }))
    state.orders = []
    state.activeOrderId = ""
    state.payments = []
    state.customerAdvances = []
    localStorage.setItem(key, JSON.stringify(saved))
  }, { key, name, phone, otherPhone })
  await page.reload()
  await expect(digi(page)).toBeVisible()
  await expect.poll(async () => (await read(page))?.invoices.map(row => row.number))
    .toEqual(["INV-QA-ADV-000", "INV-QA-ADV-001"])
  await digi(page).getByRole("button", { name: "Mute spoken replies" }).click()
  return () => expect(unexpected).toEqual([])
}

test("Assistant records the exact advance once without touching a namesake, invoice, or tender", async ({ page }) => {
  const noOutbound = await seed(page)
  const before = (await read(page))!
  expect([...invoiceDues(before.invoices, before.payments).values()].some(value => value > 0)).toBeTruthy()

  await ask(page, request())
  await expect(review(page)).toContainText(/₹\s*500\.25/u)
  await expect(review(page)).toContainText(ref)
  await expect(review(page)).toContainText(name)
  const claim = review(page).getByRole("checkbox", { name: acknowledgement })
  const confirm = review(page).getByRole("button", { name: "Confirm plan" })
  await expect(claim).not.toBeChecked()
  expect(await read(page)).toEqual(before)
  if (await confirm.isEnabled()) {
    await confirm.click()
    await expect(claim).toBeVisible()
    expect(await read(page)).toEqual(before)
  }
  await claim.check()
  await confirm.click()
  await expect(review(page)).toHaveCount(0)
  await expect.poll(async () => (await read(page))?.customerAdvances?.length).toBe(1)
  const saved = (await read(page))!
  expect(saved.customerAdvances?.[0]).toMatchObject({ amountPaise, phone, reference: ref })
  expect(saved.invoices).toEqual(before.invoices)
  expect(saved.orders).toEqual(before.orders)
  expect(saved.payments).toEqual(before.payments)
  expect(saved.products).toEqual(before.products)
  expect(saved.closings).toEqual(before.closings)
  expect(saved.dailySales).toEqual(before.dailySales)
  expect(invoiceDues(saved.invoices, saved.payments)).toEqual(invoiceDues(before.invoices, before.payments))

  await page.reload()
  await expect(digi(page)).toBeVisible()
  await expect.poll(async () => (await read(page))?.customerAdvances).toEqual(saved.customerAdvances)
  await ask(page, "Open customer phone " + phone)
  await expect(detail(page).getByText(phone, { exact: true })).toBeVisible()
  await expect(detail(page).getByText("Available recorded advance", { exact: true })).toBeVisible()
  await expect(detail(page).getByText(/₹\s*500\.25/u)).toBeVisible()
  await ask(page, "Open customer phone " + otherPhone)
  await expect(detail(page).getByText(otherPhone, { exact: true })).toBeVisible()
  await expect(detail(page).getByText(/₹\s*500\.25/u)).toHaveCount(0)

  await digi(page).getByRole("button", { name: "Commands", exact: true }).click()
  await run(page, request(otherPhone, ref.toLowerCase()))
  await expect(history(page).getByText(/already recorded|reference.*(?:used|exists|duplicate)|duplicate.*reference/i).last()).toBeVisible()
  await expect(review(page)).toHaveCount(0)
  expect((await read(page))?.customerAdvances).toEqual(saved.customerAdvances)
  noOutbound()
})

test("Dictated advance stays editable in Commands and cancellation records nothing", async ({ page }) => {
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
  expect(await read(page)).toEqual(before)

  await run(page, request(otherPhone, "ADV-002"))
  await expect(review(page)).toContainText(otherPhone)
  await review(page).getByRole("checkbox", { name: acknowledgement }).check()
  await review(page).getByRole("button", { name: "Cancel plan" }).click()
  await expect(review(page)).toHaveCount(0)
  await expect.poll(() => read(page)).toEqual(before)
  noOutbound()
})

