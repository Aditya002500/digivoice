import { expect, test, type Page } from "@playwright/test"
import { createSeedState } from "../lib/digivoice/seed"
import { batchChange, createInvoiceFor } from "../lib/digivoice/transactions"
import type { AppState, Invoice } from "../lib/digivoice/types"

const storage = "digivoice.public-demo.v1"
const buyerOrder = "ord-kavita"
const invoiceNumber = "SHOP-2026-0412"
const ambiguousInvoice = "SHOP-2026-04120"
const productId = "p-milk"
const reason = "Damaged packaging"
const acknowledgment = "I already issued this refund outside DigiVoice"

const state = (page: Page) =>
  page.evaluate<AppState | null, string>((key) =>
    JSON.parse(localStorage.getItem(key) ?? "null")?.state ?? null, storage)
const digi = (page: Page) => page.getByRole("region", { name: "Digi" })
const review = (page: Page) => page.getByRole("region", { name: "Voice action review" })
const history = (page: Page) => page.getByRole("log", { name: "Conversation history" })
const targetLine = (invoice: Invoice) => invoice.items.find(item => item.productId === productId)!
const returnRequest = (line: string, invoice = invoiceNumber) =>
  `Return item ${line} from invoice ${invoice} via upi because ${reason}`

function fixture(paid: boolean) {
  const seed = createSeedState()
  const addedA = batchChange(seed, productId, {
    code: "QA-A", made: "2020-01-01", expiry: "2099-01-01", quantity: 3, costPaise: 1500,
  })
  const withBatches = batchChange(addedA, productId, {
    code: "QA-B", made: "2020-01-01", expiry: "2098-01-01", quantity: 2, costPaise: 1800,
  })
  const sale = createInvoiceFor(withBatches, buyerOrder,
    paid ? [{ method: "upi", amountPaise: 25000, reference: "FIXTURE-ONLY" }, { method: "cash", amountPaise: 3770 }] : [])
  if (!sale.invoice) throw Error(sale.error ?? "Could not prepare test sale")
  const original: Invoice = { ...sale.invoice, number: invoiceNumber }
  const milk = targetLine(original)
  expect(milk.quantity).toBe(4)
  expect(milk.allocations?.map(a => a.code).sort()).toEqual(["QA-A", "QA-B"])
  const ambiguous: Invoice = {
    ...original, id: "return-fixture-ambiguous", number: ambiguousInvoice, orderId: "return-ambiguous-order",
    customerName: "Other buyer", items: [...original.items, { ...milk, id: "return-fixture-duplicate-line" }],
  }
  return {
    snapshot: {
      ...sale.state,
      invoices: [ambiguous, ...sale.state.invoices.map(row => row.id === original.id ? original : row)],
    },
    milk,
    original,
    ambiguous,
  }
}

async function setup(page: Page, snapshot: AppState) {
  const unexpected: string[] = []
  await page.route("**/api/digi-ai/**", route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (req.method() === "POST") unexpected.push(path)
    return route.fulfill({ json: { configured: !path.endsWith("/transcribe") } })
  })
  page.on("request", request => {
    const url = new URL(request.url())
    if (/^(?:POST|PUT|PATCH|DELETE)$/u.test(request.method()) &&
        (!/^(127\.0\.0\.1|localhost)$/u.test(url.hostname) ||
         (url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/digi-ai/"))))
      unexpected.push(url.pathname)
  })
  page.on("popup", () => unexpected.push("unexpected popup"))
  page.on("download", () => unexpected.push("unexpected download"))
  await page.goto("/demo")
  await expect.poll(async () => (await state(page))?.invoices.length).toBeGreaterThan(0)
  await page.evaluate(({ key, seeded }) => localStorage.setItem(key, JSON.stringify({ state: seeded })),
    { key: storage, seeded: snapshot })
  await page.reload()
  await expect(digi(page)).toBeVisible()
  await expect.poll(async () => (await state(page))?.invoices.map(row => row.number)).toContain(invoiceNumber)
  await page.getByRole("button", { name: "Mute spoken replies" }).click()
  return () => expect(unexpected).toEqual([])
}

async function ask(page: Page, command: string) {
  const box = digi(page).getByPlaceholder("Ask Digi — sales, stock, bills or commands")
  await box.fill(command)
  await box.press("Enter")
}

async function pickCommand(page: Page, value: string) {
  const draft = digi(page).getByRole("textbox", { name: "Editable transcript" })
  await draft.fill(value)
  await digi(page).getByRole("button", { name: "Run command" }).click()
}

function assertStock(before: AppState, after: AppState, bill: Invoice) {
  const milkBefore = before.products.find(p => p.id === productId)!
  const milkAfter = after.products.find(p => p.id === productId)!
  expect(milkAfter.stock).toBe(milkBefore.stock + 4)
  expect(milkAfter.batches?.map(({ code, quantity }) => ({ code, quantity })).sort((a, b) => a.code.localeCompare(b.code)))
    .toEqual([{ code: "QA-A", quantity: 3 }, { code: "QA-B", quantity: 2 }])
  expect(after.products.filter(p => p.id !== productId)).toEqual(before.products.filter(p => p.id !== productId))
  expect(after.stockChanges).toHaveLength((before.stockChanges?.length ?? 0) + 1)
  expect(after.stockChanges?.at(-1)).toMatchObject({
    productId, invoiceId: bill.id, before: milkBefore.stock, after: milkBefore.stock + 4,
  })
}

test("Assistant whole-line return requires external-refund acknowledgment, records once and restores exact stock", async ({ page }) => {
  const fixtureData = fixture(true)
  const noOutbound = await setup(page, fixtureData.snapshot)
  const before = (await state(page))!
  const bill = before.invoices.find(row => row.number === invoiceNumber)!
  const line = targetLine(bill)
  const request = returnRequest(line.name.toLowerCase(), invoiceNumber.toLowerCase())
  await ask(page, request)
  await expect(review(page)).toContainText(/Return whole line/i)
  await expect(review(page)).toContainText(invoiceNumber)
  await expect(review(page)).toContainText(line.name)
  await expect(review(page)).toContainText(/Credit\s*₹126(?:\.00)?/i)
  await expect(review(page)).toContainText(/Refund to record\s*₹126(?:\.00)?/i)
  await expect(review(page).getByRole("checkbox", { name: acknowledgment })).not.toBeChecked()
  await review(page).getByRole("button", { name: "Confirm plan" }).click()
  await expect(review(page).getByRole("checkbox", { name: acknowledgment })).toBeVisible()
  expect(await state(page)).toEqual(before)
  await review(page).getByRole("checkbox", { name: acknowledgment }).check()
  await review(page).getByRole("button", { name: "Cancel plan" }).click()
  await expect(review(page)).toHaveCount(0)
  expect(await state(page)).toEqual(before)

  await ask(page, request)
  const confirmRefund = review(page).getByRole("checkbox", { name: acknowledgment })
  await expect(confirmRefund).not.toBeChecked()
  expect(await state(page)).toEqual(before)
  await confirmRefund.check()
  await review(page).getByRole("button", { name: "Confirm plan" }).click()
  await expect(history(page).getByText(/Return recorded.*No money was sent/i)).toBeVisible()
  await expect.poll(async () => (await state(page))?.invoices.find(row => row.id === bill.id)?.credits?.length).toBe(1)
  const after = (await state(page))!
  const credited = after.invoices.find(row => row.id === bill.id)!
  const [credit] = credited.credits!
  expect(credit).toMatchObject({ itemIds: [line.id], amountPaise: 12600, refundPaise: 12600, reason })
  const { credits: _afterCredits, ...issued } = credited
  const { credits: _beforeCredits, ...original } = bill
  expect(issued).toEqual(original)
  expect(after.invoices.filter(row => row.id !== bill.id)).toEqual(before.invoices.filter(row => row.id !== bill.id))
  expect(after.payments).toHaveLength(before.payments.length + 1)
  expect(after.payments[0]).toMatchObject({
    invoiceId: bill.id, orderId: bill.orderId, refundFor: credit.id, method: "upi", amountPaise: -12600, createdVia: "voice",
  })
  expect(after.payments.slice(1)).toEqual(before.payments)
  expect(after.orders.find(row => row.id === bill.orderId)?.items.some(row => row.id === line.id)).toBe(false)
  assertStock(before, after, bill)

  await page.reload()
  await expect(digi(page)).toBeVisible()
  await expect.poll(() => state(page)).toEqual(after)
  await ask(page, request)
  await expect(history(page).getByText(/already returned/i)).toBeVisible()
  await expect(review(page)).toHaveCount(0)
  expect(await state(page)).toEqual(after)
  noOutbound()
})

test("Commands refuses missing, duplicate and partial targets, then records a dictated credit-only return", async ({ page }) => {
  const fixtureData = fixture(false)
  const line = fixtureData.milk
  const dictated = returnRequest(line.name)
  await page.addInitScript(value => {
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
  }, dictated)
  const noOutbound = await setup(page, fixtureData.snapshot)
  const before = (await state(page))!
  const bill = before.invoices.find(row => row.number === invoiceNumber)!
  await digi(page).getByRole("button", { name: "Commands", exact: true }).click()

  for (const [invalid, reply] of [
    [returnRequest("Unlisted fixture product"), /Could not find/i],
    [returnRequest(line.name, ambiguousInvoice), /Multiple matches/i],
    [returnRequest("1 unit of " + line.name), /whole invoice line/i],
  ] as const) {
    await pickCommand(page, invalid)
    await expect(history(page).getByText(reply)).toBeVisible()
    await expect(review(page)).toHaveCount(0)
    expect(await state(page)).toEqual(before)
  }

  const mic = digi(page).getByRole("button", { name: "Record a shop command" })
  await expect(mic).toBeEnabled()
  await mic.click()
  await expect(digi(page).getByRole("textbox", { name: "Editable transcript" })).toHaveValue(dictated)
  await expect(review(page)).toHaveCount(0)
  expect(await state(page)).toEqual(before)
  await digi(page).getByRole("button", { name: "Run command" }).click()
  await expect(review(page)).toContainText(/Return whole line/i)
  await expect(review(page)).toContainText(/Refund to record\s*₹0(?:\.00)?/i)
  await expect(review(page).getByRole("checkbox", { name: acknowledgment })).toHaveCount(0)
  await review(page).getByRole("button", { name: "Confirm plan" }).click()
  await expect(history(page).getByText(/Return recorded.*No money was sent/i)).toBeVisible()
  await expect.poll(async () => (await state(page))?.invoices.find(row => row.id === bill.id)?.credits?.length).toBe(1)
  const after = (await state(page))!
  expect(after.invoices.find(row => row.id === bill.id)?.credits?.[0])
    .toMatchObject({ itemIds: [line.id], amountPaise: 12600, refundPaise: 0, reason })
  expect(after.payments).toEqual(before.payments)
  expect(after.invoices.find(row => row.number === ambiguousInvoice))
    .toEqual(before.invoices.find(row => row.number === ambiguousInvoice))
  assertStock(before, after, bill)
  noOutbound()
})

test("a refund review crossing India midnight does not record a credit or refund", async ({ page }) => {
  const fixtureData = fixture(true)
  const noOutbound = await setup(page, fixtureData.snapshot)
  const before = (await state(page))!
  await page.clock.setFixedTime(new Date("2026-12-17T18:29:50Z"))
  await ask(page, returnRequest(fixtureData.milk.name))
  await expect(review(page)).toContainText(/Return whole line/i)
  await review(page).getByRole("checkbox", { name: acknowledgment }).check()
  await page.clock.setFixedTime(new Date("2026-12-17T18:30:01Z"))
  await review(page).getByRole("button", { name: "Confirm plan" }).click()
  await expect(history(page).getByText(/return date changed/i)).toBeVisible()
  await expect(review(page)).toHaveCount(0)
  expect(await state(page)).toEqual(before)
  noOutbound()
})
