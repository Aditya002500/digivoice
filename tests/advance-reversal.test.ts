import assert from "node:assert/strict"
import test from "node:test"
import { randomUUID } from "node:crypto"
import { appendAdvanceApplication, appendAdvanceReversal, appendCustomerAdvance, availableCustomerAdvance, parseAdvanceReversal, prepareAdvanceApplication, prepareAdvanceReversal } from "../lib/digi-ai/customer-advance"
import { invoiceDues, liveAdvanceApplications } from "../lib/digivoice/billing"
import { buildCustomerProfiles } from "../lib/digivoice/customer-360"
import { createSeedState } from "../lib/digivoice/seed"
import { createInvoiceFor, returnLines } from "../lib/digivoice/transactions"
import type { AppState } from "../lib/digivoice/types"
import { validateRetail } from "../lib/server/retail-validation"
const t = Date.parse("2026-12-17T04:29:00.000Z")
const phone = "9876543210", name = "Synthetic Reversal QA"
const iso = (n: number) => new Date(t + n).toISOString()
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value))
function fixture() {
  const seed = createSeedState()
  const sale = createInvoiceFor({ ...seed, orders: seed.orders.map(row =>
    row.id === "ord-kavita" ? { ...row, customerName: name, customerPhone: phone } : row) }, "ord-kavita", [], iso(0))
  const invoice = sale.invoice!
  assert.ok(invoice)
  const state = appendCustomerAdvance(sale.state, { id: randomUUID(), phone, customerName: name, amountPaise: 50025, method: "upi",
    reference: "UNIT-REVERSE-01", receiptConfirmed: true, createdAt: iso(1) })
  const apply = (from: AppState, amountPaise: number, when: number) => appendAdvanceApplication(from,
    prepareAdvanceApplication(from, { invoiceNumber: invoice.number, amountPaise }, randomUUID(), t + when).entry)
  const applied = apply(state, 10025, 2)
  const reverse = (from: AppState, applicationId?: string, when = 10) => prepareAdvanceReversal(from, {
    invoiceNumber: invoice.number, applicationId,
  }, randomUUID(), t + when)
  const balance = (from: AppState) => availableCustomerAdvance(from, buildCustomerProfiles(from.invoices, from.payments, from.orders, from.customers)
    .find(row => row.phone === phone)!)
  return { applied, state, invoice, apply, reverse, balance }
}

test("reversal restores both balances exactly without changing payment, sale or allocation rows", () => {
  const { applied, state, invoice, reverse, balance } = fixture()
  assert.deepEqual(parseAdvanceReversal("Reverse advance application on invoice " + invoice.number), { invoiceNumber: invoice.number, applicationId: undefined })
  assert.ok("message" in parseAdvanceReversal("Undo advance on latest invoice")!)
  const review = reverse(applied)
  const restored = appendAdvanceReversal(applied, review.entry)
  const { customerAdvanceReversals, ...unchanged } = restored
  assert.deepEqual(unchanged, applied)
  assert.deepEqual(customerAdvanceReversals, [review.entry])
  assert.equal(balance(applied), 40000)
  assert.equal(balance(restored), balance(state))
  assert.equal(invoiceDues(restored.invoices, restored.payments, liveAdvanceApplications(restored)).get(invoice.id), invoice.totalPaise)
  validateRetail(copy(restored), copy(applied))
  validateRetail(copy(restored), copy(restored))
  assert.throws(() => appendAdvanceReversal(restored, review.entry), /already reversed/i)
  assert.throws(() => validateRetail(copy(applied), copy(restored)), /reversal/i)
  assert.throws(() => validateRetail(copy({ ...restored, shop: { ...restored.shop, name: "Unrelated" } }), copy(applied)))
})

test("invoice returns remain blocked until every live application is separately reversed", () => {
  const { applied, invoice, apply, reverse } = fixture()
  const twice = apply(applied, 5000, 3)
  const [a, b] = twice.customerAdvanceApplications!
  assert.throws(() => reverse(twice), /exact ID/i)
  assert.throws(() => reverse(twice, randomUUID()), /No matching/i)
  const first = appendAdvanceReversal(twice, reverse(twice, a.id).entry)
  assert.throws(() => returnLines(first, invoice.id, [invoice.items[0].id], "Damaged", "upi"), /not supported/i)
  const restored = appendAdvanceReversal(first, reverse(first, b.id, 11).entry)
  assert.throws(() => apply(restored, 500, 9), /reversal date/i)
  const returned = returnLines(restored, invoice.id, [invoice.items[0].id], "Damaged", "upi", { at: iso(15), via: "manual" })
  validateRetail(copy(returned), copy(restored))
  assert.equal(returned.customerAdvanceReversals?.length, 2)
  assert.throws(() => validateRetail(copy(returned), copy(first)))
})
