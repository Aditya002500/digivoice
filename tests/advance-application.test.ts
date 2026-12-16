import assert from "node:assert/strict"
import test from "node:test"
import { appendAdvanceApplication, appendCustomerAdvance, availableCustomerAdvance, parseAdvanceApplication, prepareAdvanceApplication } from "../lib/digi-ai/customer-advance"
import { customerBalances, customerKey, invoiceDues } from "../lib/digivoice/billing"
import { buildCustomerProfiles, customerCsv } from "../lib/digivoice/customer-360"
import { createSeedState } from "../lib/digivoice/seed"
import { collect, createInvoiceFor, returnLines, returnQuantity } from "../lib/digivoice/transactions"
import type { AppState, CustomerAdvanceApplication } from "../lib/digivoice/types"
import { validateRetail } from "../lib/server/retail-validation"

const saleAt = "2026-12-17T04:29:00.000Z"
const now = "2026-12-17T04:30:00.000Z"
const id = "a67cf92f-ee77-42d9-a8a6-88bcff434e97"
const anotherId = "f67cf92f-ee77-42d9-a8a6-88bcff434e97"
const phone = "9876543210"
const name = "QA Advance Owner"
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value))
function fixture() {
  const seed = createSeedState()
  const bill = createInvoiceFor({ ...seed, orders: seed.orders.map(order =>
    order.id === "ord-kavita" ? { ...order, customerName: name, customerPhone: phone } : order) }, "ord-kavita", [], saleAt)
  const invoice = bill.invoice!
  assert.ok(invoice)
  const state = appendCustomerAdvance(bill.state, { id: anotherId, phone, customerName: name, amountPaise: 50025,
    method: "upi", reference: "UNIT-ADVANCE-01", receiptConfirmed: true, createdAt: saleAt })
  const input = { invoiceNumber: invoice.number, amountPaise: 10025 }
  const plan = prepareAdvanceApplication(state, input, id, Date.parse(now))
  return { state, invoice, plan, input }
}

test("local advance applications require exact paise and full invoice number", () => {
  assert.deepEqual(parseAdvanceApplication("Hey Digi, apply advance of ₹100.25 to invoice INV-20261216-0001."), {
    amountPaise: 10025, invoiceNumber: "INV-20261216-0001",
  })
  assert.equal(parseAdvanceApplication("Record an advance"), null)
  for (const raw of ["Apply advance of ₹0 to invoice INV-001", "Apply advance of ₹90.775 to invoice INV-001",
    "Apply advance to last invoice", "Use advance of ₹10 to invoice INV", "Apply advance of ₹1000000000.00 to invoice INV-001"])
    assert.ok(parseAdvanceApplication(raw) && "message" in parseAdvanceApplication(raw)!, raw)
})

test("allocation lowers only invoice due and available advance while keeping real receipts unchanged", () => {
  const { state, invoice, plan } = fixture()
  const next = appendAdvanceApplication(state, plan.entry)
  const { customerAdvanceApplications, ...unchanged } = next
  assert.deepEqual(unchanged, state)
  assert.deepEqual(customerAdvanceApplications, [plan.entry])
  const due = invoiceDues(next.invoices, next.payments, customerAdvanceApplications).get(invoice.id)!
  assert.equal(due, invoice.totalPaise - 10025)
  const profiles = buildCustomerProfiles(next.invoices, next.payments, next.orders, next.customers, customerAdvanceApplications)
  const customer = profiles.find(row => row.phone === phone)!
  assert.equal(customerOutstanding(customer), due)
  assert.equal(customer.paidPaise, 0)
  assert.equal(availableCustomerAdvance(next, customer, profiles), 40000)
  const book = customerBalances(next.invoices, next.payments, customerAdvanceApplications).find(row => row.phone === phone)!
  assert.equal(book.outstandingPaise, due)
  assert.equal(book.paidPaise, 0)
  assert.match(customerCsv(customer), /Advance applied/)
  validateRetail(copy(next), copy(state))
  validateRetail(copy(next), copy(next))
  const key = customerKey(name, phone)
  assert.throws(() => collect(next, key, [{ amountPaise: due + 1, method: "upi" }], invoice.id, "manual", now), /exceeds the outstanding balance/i)
  const received = collect(next, key, [{ amountPaise: due, method: "upi" }], invoice.id, "manual", now)
  assert.equal(invoiceDues(received.invoices, received.payments, customerAdvanceApplications).get(invoice.id), 0)
  assert.equal(received.payments.find(row => row.invoiceId === invoice.id)?.amountPaise, due)
  validateRetail(copy(received), copy(next))
})
function customerOutstanding(row: { outstandingPaise: number }) { return Math.max(row.outstandingPaise, 0) }

test("application refuses ambiguity, legacy receipts, chronology, duplicate id and overspending", () => {
  const { state, invoice, plan, input } = fixture()
  const next = appendAdvanceApplication(state, plan.entry)
  assert.throws(() => appendAdvanceApplication(next, plan.entry), /already/)
  assert.throws(() => appendAdvanceApplication(state, { ...plan.entry, id: anotherId }), /already/)
  assert.throws(() => appendAdvanceApplication(state, { ...plan.entry, amountPaise: 50026 }), /available/)
  assert.throws(() => appendAdvanceApplication(state, { ...plan.entry, createdAt: "2026-12-17T04:28:00.000Z" }), /date/)
  assert.throws(() => appendAdvanceApplication(state, { ...plan.entry, phone: "9876543211" }), /could not|match/i)
  assert.throws(() => prepareAdvanceApplication({ ...state, invoices: [...state.invoices, { ...invoice, id: "duplicate" }] }, input, id, Date.parse(now)), /more than one/i)
  const unlinked = { ...state, payments: [...state.payments, {
    id: "unlinked-legacy", customerName: name, customerPhone: phone, amountPaise: 1000,
    createdAt: saleAt, method: "upi", createdVia: "manual",
  }] } satisfies AppState
  assert.throws(() => appendAdvanceApplication(unlinked, plan.entry), /unlinked receipts/)
})

test("server rejects tampering or external returns after application; settlements remain append-only", () => {
  const { state, invoice, plan } = fixture()
  const next = appendAdvanceApplication(state, plan.entry)
  const line = invoice.items[0]
  assert.throws(() => returnLines(next, invoice.id, [line.id], "Damaged", "upi"), /not supported/)
  assert.throws(() => returnQuantity(next, invoice.id, line.id, 1, "Damaged", "upi", { at: now, via: "manual" }), /not supported/)
  const simultaneous = returnLines(state, invoice.id, [line.id], "Damaged", "upi", { at: now, via: "manual" })
  assert.throws(() => validateRetail(copy({ ...simultaneous, customerAdvanceApplications: [plan.entry] }), copy(next)), /application ledger/)
  assert.throws(() => validateRetail(copy(state), copy(next)), /application ledger/)
  assert.throws(() => validateRetail(copy({ ...next, shop: { ...next.shop, name: "Other" } }), copy(state)))
  for (const mutate of [{ amountPaise: 100.25 }, { invoiceId: "no-such-invoice" }, { phone: "9876543211" }, { createdAt: saleAt.slice(0,10) }]) {
    const row = { ...plan.entry, ...mutate } satisfies CustomerAdvanceApplication
    assert.throws(() => validateRetail(copy({ ...state, customerAdvanceApplications: [row] }), copy(state)))
  }
})

test("legacy receipt waterfall precedes any explicit internal application", () => {
  const { state, invoice } = fixture()
  const older = { ...invoice, id: "older-sale", orderId: "older-order", createdAt: "2026-12-15T00:00:00.000Z" }
  const legacy = { id: "legacy", customerName: name, customerPhone: phone, amountPaise: invoice.totalPaise,
    createdAt: saleAt, method: "upi", createdVia: "manual" } as const
  const result = invoiceDues([invoice, older], [legacy], [{ invoiceId: invoice.id, amountPaise: 10025 }])
  assert.equal(result.get(older.id), 0)
  assert.equal(result.get(invoice.id), invoice.totalPaise - 10025)
})
