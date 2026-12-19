import { expect, test, type Page } from "@playwright/test"
import { invoiceDues } from "../lib/digivoice/billing"
import { createSeedState } from "../lib/digivoice/seed"
import { batchChange, createInvoiceFor } from "../lib/digivoice/transactions"
import type { AppState, Invoice } from "../lib/digivoice/types"

const storage = "digivoice.public-demo.v1"
const code = "SHOP-2026-0485"
const fakeCode = "SHOP-2026-04850"
const milk = "p-milk"
const paidPaise = 25000
const ack = "I already issued this refund outside DigiVoice"

function fixture(paid = paidPaise) {
  const template = createSeedState()
  const received = batchChange(batchChange(template, milk, {
    code: "PART-A", made: "2020-01-01", expiry: "2099-01-01", quantity: 3, costPaise: 1500,
  }), milk, {
    code: "PART-B", made: "2020-01-01", expiry: "2098-01-01", quantity: 2, costPaise: 1800,
  })
  const sale = createInvoiceFor(received, "ord-kavita",
    paid ? [{ method: "upi", amountPaise: paid, reference: "PARTIAL-RETURN-FIXTURE" }] : [])
  if (!sale.invoice) throw Error(sale.error ?? "Could not seed checkout")
  const invoice = { ...sale.invoice, number: code }
  const companion: Invoice = { ...invoice, id: "partial-companion", number: fakeCode, orderId: "decoy-sale",
    customerName: "Other buyer" }
  const line = invoice.items.find(row => row.productId === milk)!
  expect(line.quantity).toBe(4)
  expect(line.unit).toBe("packet")
  expect(line.allocations?.map(({ code, quantity }) => [code, quantity]))
    .toEqual([["PART-B", 2], ["PART-A", 2]])
  const snapshot = {
    ...sale.state,
    invoices: [companion, ...sale.state.invoices.map(row => row.id === invoice.id ? invoice : row)],
  }
  return { snapshot, invoice, line, companion }
}

const shop = (page: Page) =>
  page.evaluate<AppState | null, string>((key) => JSON.parse(localStorage.getItem(key) ?? "null")?.state ?? null, storage)
const digi = (page: Page) => page.getByRole("region", { name: "Digi" })
const review = (page: Page) => page.getByRole("region", { name: "Voice action review" })
const history = (page: Page) => page.getByRole("log", { name: "Conversation history" })
const request = (qty: number, name: string, reason: string) =>
  "Return " + qty + (qty === 1 ? " unit" : " units") + " of " + name + " from invoice " + code + " via upi because " + reason

async function seed(page: Page, snapshot: AppState) {
  const outbound: string[] = []
  await page.route("**/api/digi-ai/**", route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (req.method() === "POST") outbound.push(path)
    return route.fulfill({ json: { configured: !path.endsWith("/transcribe") } })
  })
  page.on("request", req => {
    const url = new URL(req.url())
    if (/^(?:POST|PUT|PATCH|DELETE)$/u.test(req.method()) &&
        (!/^(127\.0\.0\.1|localhost)$/u.test(url.hostname) ||
         (url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/digi-ai/")))) outbound.push(url.pathname)
  })
  page.on("download", () => outbound.push("browser download"))
  page.on("popup", () => outbound.push("browser popup"))
  await page.goto("/demo")
  await expect.poll(async () => (await shop(page))?.invoices.length).toBeGreaterThan(0)
  await page.evaluate(({ key, snapshot }) => localStorage.setItem(key, JSON.stringify({ state: snapshot })), { key: storage, snapshot })
  await page.reload()
  await expect(digi(page)).toBeVisible()
  await expect.poll(async () => (await shop(page))?.invoices.map(row => row.number)).toContain(code)
  await digi(page).getByRole("button", { name: "Mute spoken replies" }).click()
  return () => expect(outbound).toEqual([])
}

async function ask(page: Page, text: string) {
  const input = digi(page).getByPlaceholder("Ask Digi — sales, stock, bills or commands")
  await input.fill(text)
  await input.press("Enter")
}

async function commands(page: Page, text: string) {
  await digi(page).getByRole("textbox", { name: "Editable transcript" }).fill(text)
  await digi(page).getByRole("button", { name: "Run command" }).click()
}

async function applyPartial(page: Page, creditCount: number, refund: string) {
  await expect(review(page)).toContainText(/Return quantity/i)
  await expect(review(page)).toContainText(code)
  await expect(review(page)).toContainText(refund)
  await review(page).getByRole("checkbox", { name: ack }).check()
  await review(page).getByRole("button", { name: "Confirm plan" }).click()
  await expect.poll(async () => (await shop(page))?.invoices.find(row => row.number === code)?.credits?.length).toBe(creditCount)
  await expect(history(page).getByText(/Return recorded.*No money was sent/i).last()).toBeVisible()
  await expect(review(page)).toHaveCount(0)
  return (await shop(page))!
}

function counts(state: AppState, expected: { stock: number; a: number; b: number; residual: number; total: number }, invoice: Invoice, lineId: string) {
  const product = state.products.find(row => row.id === milk)!
  expect(product.stock).toBe(expected.stock)
  expect(product.batches?.find(row => row.code === "PART-A")?.quantity).toBe(expected.a)
  expect(product.batches?.find(row => row.code === "PART-B")?.quantity).toBe(expected.b)
  const order = state.orders.find(row => row.id === invoice.orderId)!
  expect(order.items.find(row => row.id === lineId)?.quantity ?? 0).toBe(expected.residual)
  expect(order.totalPaise).toBe(expected.total)
}

test("Assistant and Commands prorate exact residual quantities, refunds and FEFO stock across reload", async ({ page }) => {
  const { snapshot, invoice, line, companion } = fixture()
  const noOutbound = await seed(page, snapshot)
  const before = (await shop(page))!
  expect(invoiceDues(before.invoices, before.payments).get(invoice.id)).toBe(3770)
  counts(before, { stock: 55, a: 1, b: 0, residual: 4, total: 28770 }, invoice, line.id)

  await ask(page, request(2, line.name.toLowerCase(), "damaged packaging"))
  await expect(review(page)).toContainText(/Return quantity/i)
  await expect(review(page)).toContainText(/2\s+packets?/i)
  await expect(review(page)).toContainText(/Credit\s*₹63(?:\.00)?/i)
  await expect(review(page)).toContainText(/Remaining due\s*₹0(?:\.00)?/i)
  await expect(review(page)).toContainText(/Refund to record\s*₹25\.30/i)
  const claim = review(page).getByRole("checkbox", { name: ack })
  await expect(claim).not.toBeChecked()
  await review(page).getByRole("button", { name: "Confirm plan" }).click()
  await expect(claim).toBeVisible()
  expect(await shop(page)).toEqual(before)
  const half = await applyPartial(page, 1, "₹25.30")
  counts(half, { stock: 57, a: 1, b: 2, residual: 2, total: 22470 }, invoice, line.id)

  await page.reload()
  await expect(digi(page)).toBeVisible()
  await expect.poll(() => shop(page)).toEqual(half)
  await digi(page).getByRole("button", { name: "Commands", exact: true }).click()
  await commands(page, request(3, line.name, "too many packets"))
  await expect(history(page).getByText(/Only 2.*remain/i)).toBeVisible()
  await expect(review(page)).toHaveCount(0)
  expect(await shop(page)).toEqual(half)

  await commands(page, request(1, line.name, "one more damaged"))
  const three = await applyPartial(page, 2, "₹31.50")
  counts(three, { stock: 58, a: 2, b: 2, residual: 1, total: 19320 }, invoice, line.id)
  await commands(page, request(1, line.name, "final damaged packet"))
  const all = await applyPartial(page, 3, "₹31.50")
  counts(all, { stock: 59, a: 3, b: 2, residual: 0, total: 16170 }, invoice, line.id)

  const saved = all.invoices.find(row => row.id === invoice.id)!
  const { credits, ...issued } = saved
  const { credits: _fixtureCredits, ...original } = invoice
  expect(issued).toEqual(original)
  expect(all.invoices.find(row => row.id === companion.id)).toEqual(companion)
  expect(credits).toHaveLength(3)
  expect(credits).toMatchObject([
    { itemIds: [line.id], quantityReturn: { itemId: line.id, baseUnits: 2, stockUnit: "packet" },
      amountPaise: 6300, refundPaise: 2530, reason: "damaged packaging" },
    { itemIds: [line.id], quantityReturn: { itemId: line.id, baseUnits: 1, stockUnit: "packet" },
      amountPaise: 3150, refundPaise: 3150, reason: "one more damaged" },
    { itemIds: [line.id], quantityReturn: { itemId: line.id, baseUnits: 1, stockUnit: "packet" },
      amountPaise: 3150, refundPaise: 3150, reason: "final damaged packet" },
  ])
  expect(invoiceDues(all.invoices, all.payments).get(invoice.id)).toBe(0)
  expect(all.payments).toHaveLength(before.payments.length + 3)
  for (const credit of credits!) {
    const refunds = all.payments.filter(p => p.refundFor === credit.id)
    expect(refunds).toHaveLength(1)
    expect(refunds[0]).toMatchObject({
      invoiceId: invoice.id, orderId: invoice.orderId, method: "upi", amountPaise: -credit.refundPaise, createdVia: "voice",
    })
  }
  expect(all.payments.filter(p => !p.refundFor)).toEqual(before.payments.filter(p => !p.refundFor))
  expect(all.products.filter(row => row.id !== milk)).toEqual(before.products.filter(row => row.id !== milk))
  expect(all.stockChanges?.slice(before.stockChanges?.length ?? 0).map(row => [row.invoiceId, row.before, row.after]))
    .toEqual([[invoice.id, 55, 57], [invoice.id, 57, 58], [invoice.id, 58, 59]])

  await commands(page, request(1, line.name, "repeat after depletion"))
  await expect(history(page).getByText(/already returned|Only 0.*remain|no .*remain|nothing .*return/i).last()).toBeVisible()
  await expect(review(page)).toHaveCount(0)
  expect(await shop(page)).toEqual(all)
  noOutbound()
})

test("dictated partial return waits for Commands review; cancelling changes no records or inventory", async ({ page }) => {
  const { snapshot, line } = fixture(0)
  const voice = request(2, line.name, "synthetic microphone test")
  await page.addInitScript(text => {
    Object.assign(window, {
      SpeechRecognition: class {
        onresult?: (event: unknown) => void
        onend?: () => void
        start() {
          setTimeout(() => {
            this.onresult?.({ results: [Object.assign([{ transcript: text }], { isFinal: true })] })
            this.onend?.()
          }, 30)
        }
        abort() {}
      },
    })
  }, voice)
  const noOutbound = await seed(page, snapshot)
  const before = (await shop(page))!
  await digi(page).getByRole("button", { name: "Commands", exact: true }).click()
  await digi(page).getByRole("button", { name: "Record a shop command" }).click()
  await expect(digi(page).getByRole("textbox", { name: "Editable transcript" })).toHaveValue(voice)
  await expect(review(page)).toHaveCount(0)
  expect(await shop(page)).toEqual(before)
  await digi(page).getByRole("button", { name: "Run command" }).click()
  await expect(review(page)).toContainText(/Return quantity/i)
  await expect(review(page)).toContainText(/Credit\s*₹63(?:\.00)?/i)
  await expect(review(page)).toContainText(/Refund to record\s*₹0(?:\.00)?/i)
  await expect(review(page).getByRole("checkbox", { name: ack })).toHaveCount(0)
  await review(page).getByRole("button", { name: "Cancel plan" }).click()
  await expect(review(page)).toHaveCount(0)
  expect(await shop(page)).toEqual(before)
  noOutbound()
})
