import assert from "node:assert/strict"
import test from "node:test"
import { parseCsvReport, prepareCsvReport } from "../lib/digi-ai/csv-reports"
import { createSeedState } from "../lib/digivoice/seed"
import { createInvoiceFor, returnLines } from "../lib/digivoice/transactions"

test("invoice CSV uses one explicit India-time period; no share, send, or mixed action", () => {
  assert.deepEqual(parseCsvReport("Download invoice summary CSV for this month"), { report: "invoice-summary", period: "month" })
  assert.deepEqual(parseCsvReport("aaj ka invoice summary CSV download karo"), { report: "invoice-summary", period: "today" })
  assert.deepEqual(parseCsvReport("आज का बिल सारांश सीएसवी डाउनलोड करो"), { report: "invoice-summary", period: "today" })
  for (const command of [
    "Download invoice summary CSV", "Download invoice summary CSV for last month",
    "Download invoice summary CSV for today and email", "Send invoice summary CSV",
  ]) assert.ok("message" in parseCsvReport(command)!)
})

test("invoice CSV reports aggregate issued amount and credits, not receipts or customer data", () => {
  const seed = createSeedState()
  const order = seed.orders.find(order => order.status === "READY")!
  const issue = "2026-12-16T18:30:00.000Z"
  const sale = createInvoiceFor(seed, order.id, [], issue)
  assert.ok(sale.invoice)
  const invoice = sale.invoice
  const returned = returnLines(sale.state, invoice.id, [invoice.items[0].id], "private-reason", "cash")
  const current = returned.invoices.find(row => row.id === invoice.id)!
  const credit = current.credits![0].amountPaise
  assert.ok(credit > 0)
  const now = Date.parse("2026-12-16T18:40:00.000Z")
  const state = { ...returned, invoices: [
    { ...current, createdAt: "2026-12-16T18:29:59.999Z", id: "old-fixture" },
    { ...current, id: "current-fixture", number: "PRIVATE-INV-ID",
      customerName: "PRIVATE-CUSTOMER", customerPhone: "9900110022",
      customerEmail: "private-customer@example.test" },
    { ...current, createdAt: "2026-12-16T18:40:01.000Z", id: "future-fixture" },
  ] }
  const result = prepareCsvReport(state, { report: "invoice-summary", period: "today" }, now)
  assert.equal(result.filename, "invoice-summary-today.csv")
  assert.equal(result.istDay, "2026-12-17")
  assert.equal(result.body, "invoice_issue_period,reviewed_ist_date,invoice_count,issued_total_paise,recorded_credits_paise,net_billed_paise\r\n" +
    `today,2026-12-17,1,${invoice.totalPaise},${credit},${invoice.totalPaise - credit}\r\n`)
  assert.doesNotMatch(result.body, /PRIVATE|private|9900110022/)
  assert.match(result.description, /not receipts.*local download only/i)
  assert.throws(() => prepareCsvReport({ ...state, invoices: [current, current] }, { report: "invoice-summary", period: "today" }, now), /not unique/)
  assert.throws(() => prepareCsvReport({ ...state, invoices: [{ ...current, totalPaise: NaN }] }, { report: "invoice-summary", period: "today" }, now), /not be verified/)
})
