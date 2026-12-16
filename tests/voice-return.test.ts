import assert from "node:assert/strict"
import test from "node:test"
import { hasSavedVoiceReturn, parseVoiceReturn, prepareWholeLineReturn } from "../lib/digi-ai/voice-return"
import { createSeedState } from "../lib/digivoice/seed"
import { available, batchChange, createInvoiceFor } from "../lib/digivoice/transactions"
import { validateRetail } from "../lib/server/retail-validation"

const at = "2026-12-17T04:30:00.000Z"
const now = Date.parse(at)
const batch = { code: "batch-a", made: "2026-01-01", expiry: "2099-01-01", quantity: 3, costPaise: 1500 }
function fixture(amountPaise: number) {
  const seed = createSeedState()
  const stocked = batchChange(batchChange(seed, "p-milk", batch), "p-milk", {
    ...batch, code: "batch-b", expiry: "2098-01-01", quantity: 2,
  })
  const { state, invoice } = createInvoiceFor(stocked, "ord-kavita", amountPaise ? [{ method: "upi", amountPaise }] : [], at)
  assert.ok(invoice)
  return { state, invoice, op: {
    tool: "return_item", product: invoice.items[0].name, invoice: invoice.number, reason: "Damaged package", method: "upi",
  } as const }
}

test("exact whole-line request requires literal invoice, product, method and reason", () => {
  const { invoice, op } = fixture(0)
  assert.deepEqual(parseVoiceReturn("Hey Digi, Return item " + op.product + " from invoice " + invoice.number + " via UPI because Damaged package"), op)
  for (const request of [
    "Return 2 litres of milk from invoice INV-23 via upi because damaged",
    "Return item 2 kg Rice from invoice INV-23 via cash because damaged",
    "Return item Rice from invoice INV-23 via bank because damaged",
    "Return item Rice from invoice INV-23 because damaged",
    "Return item Rice from invoice INV-23 via cash",
    "Refund invoice INV-23",
  ]) assert.ok("message" in parseVoiceReturn(request)!)
  assert.equal(parseVoiceReturn("Return to counter"), null)
  assert.equal(parseVoiceReturn("Open invoice INV-23"), null)
})

test("paid whole-line return records exact credit, a single linked refund and both original stock batches", () => {
  const { state, invoice, op } = fixture(28770)
  const next = prepareWholeLineReturn(state, op, now)
  const review = next.review
  assert.equal(review.credit.amountPaise, 12600)
  assert.equal(review.refund?.amountPaise, -12600)
  assert.equal(review.refund?.createdVia, "voice")
  assert.equal(review.due, 0)
  assert.equal(review.product.stock, 59)
  assert.deepEqual(review.product.batches?.map(b => [b.code, b.quantity]), [["batch-b", 2], ["batch-a", 3]])
  const credited = next.state.invoices.find(i => i.id === invoice.id)!
  assert.deepEqual({ ...credited, credits: undefined }, { ...invoice, credits: undefined })
  assert.equal(invoice.credits, undefined)
  assert.ok(hasSavedVoiceReturn(next.state, review))
  assert.ok(!hasSavedVoiceReturn({ ...next.state, payments: state.payments }, review))
  assert.ok(!hasSavedVoiceReturn({ ...next.state, products: state.products }, review))
  validateRetail(JSON.parse(JSON.stringify(next.state)), JSON.parse(JSON.stringify(state)))
  assert.throws(() => prepareWholeLineReturn(next.state, op, now), /already returned/)
})

test("unpaid credit has no refund; partial payment refunds only the excess; cash closing applies on its India date", () => {
  const unpaid = fixture(0)
  const result = prepareWholeLineReturn(unpaid.state, unpaid.op, now)
  assert.equal(result.review.refund, undefined)
  assert.equal(result.review.due, 16170)
  const partial = fixture(19170)
  const closing = { date: "2026-12-17", openingPaise: 0, payoutsPaise: 0, countedPaise: 0 } as NonNullable<typeof partial.state.closings>[number]
  const state = { ...partial.state, closings: [closing] }
  assert.throws(() => prepareWholeLineReturn(state, { ...partial.op, method: "cash" }, now), /drawer is closed/)
  const upi = prepareWholeLineReturn(state, partial.op, now)
  assert.equal(upi.review.refund?.amountPaise, -3000)
  assert.equal(upi.review.due, 0)
})

test("ambiguous invoices and lines, missing batches, and mismatched targets fail closed", () => {
  const { state, invoice, op } = fixture(0)
  assert.throws(() => prepareWholeLineReturn(state, { ...op, invoice: "INV-0" }, now), /Could not find/)
  assert.throws(() => prepareWholeLineReturn({ ...state, invoices: [invoice, ...state.invoices] }, op, now), /Multiple matches/)
  const duplicate = { ...invoice, items: [...invoice.items, { ...invoice.items[0], id: "same-name" }] }
  assert.throws(() => prepareWholeLineReturn({ ...state, invoices: [duplicate] }, op, now), /Multiple matches/)
  const withoutBatch = state.products.map(p => p.id === "p-milk" ? { ...p, batches: [] } : p)
  assert.throws(() => prepareWholeLineReturn({ ...state, products: withoutBatch }, op, now), /original stock batches/)
  const expiredBatch = state.products.map(p => p.id === "p-milk" ? {
    ...p, batches: p.batches?.map(b => ({ ...b, expiry: "2026-01-02" })),
  } : p)
  const next = prepareWholeLineReturn({ ...state, products: expiredBatch }, op, now)
  assert.equal(available(next.review.product, "2026-12-17"), 54)
})
