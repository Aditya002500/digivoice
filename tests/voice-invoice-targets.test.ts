import assert from "node:assert/strict"
import test from "node:test"
import { createSeedState } from "../lib/digivoice/seed"
import { invoiceDues } from "../lib/digivoice/billing"
import { preparePlan } from "../lib/digi-ai/voice-executor"
import { localPlan } from "../lib/digi-ai/voice-routing"

test("a named checkout and PDF can run in one review without billing the active cart", () => {
  const base = createSeedState()
  const untouched = structuredClone(base)
  const target = base.orders.find(o => o.customerName === "Sunita Devi")!
  assert.notEqual(base.activeOrderId, target.id)
  const steps = localPlan("Checkout order " + target.code + " and download the invoice")!
  const { state, effects } = preparePlan(base, steps)
  const issued = state.invoices.find(bill => bill.orderId === target.id)!
  assert.ok(issued)
  assert.equal(state.activeOrderId, base.activeOrderId)
  assert.equal(state.orders.find(o => o.id === base.activeOrderId)?.status, base.orders.find(o => o.id === base.activeOrderId)?.status)
  assert.deepEqual(effects, [{ tool: "invoice_file", invoice: issued.number, mode: "pdf" }])
  assert.equal(invoiceDues(state.invoices, state.payments).get(issued.id), issued.totalPaise)
  assert.throws(() => preparePlan(state, steps), /already closed/)
  assert.throws(() => preparePlan(base, [{ tool: "checkout", order: "ORD-UNKNOWN", payments: [] }]), /Could not find/)
  assert.deepEqual(base, untouched)
})

test("voice receipts apply only to the named invoice even when customers share a name", () => {
  const seed = createSeedState()
  const sample = seed.invoices[0]
  const first = { ...sample, id: "bill-a", number: "INV-PROBE-0001", customerName: "Rahul", customerPhone: "9000000001" }
  const second = { ...sample, id: "bill-b", number: "INV-PROBE-0002", customerName: "Rahul", customerPhone: "9000000002" }
  const base = { ...seed, invoices: [first, second], payments: [] }
  const command = localPlan("Record ₹2 through UPI on invoice " + second.number)
  // Through/using syntax is deliberately recognized without a model for the exact invoice form.
  assert.ok(command)
  const { state, results } = preparePlan(base, command)
  assert.equal(state.payments.length, 1)
  assert.equal(state.payments[0].invoiceId, second.id)
  assert.equal(state.payments[0].customerPhone, second.customerPhone)
  assert.match(results[0], new RegExp(second.number))
  assert.equal(invoiceDues(state.invoices, state.payments).get(first.id), first.totalPaise)
  const payment = { tool: "payment", invoice: second.number, amount: 2, method: "upi" } as const
  assert.throws(() => preparePlan(base, [{ ...payment, customer: first.customerPhone }]), /does not belong/)
  assert.throws(() => preparePlan(base, [{ ...payment, invoice: "current" }]), /No invoice was generated/)
  assert.throws(() => preparePlan(base, [{ ...payment, invoice: "INV-PROBE" }]), /Could not find/)
  assert.throws(() => preparePlan(base, [{ tool: "payment", amount: 2, method: "upi" }]), /Specify a customer/)
  assert.equal(base.payments.length, 0)
})

test("the current invoice refers only to an earlier checkout within the same plan", () => {
  const base = createSeedState()
  const { state } = preparePlan(base, [
    { tool: "checkout", payments: [] },
    { tool: "payment", invoice: "current", amount: 1, method: "cash" },
  ])
  const paidInvoice = state.invoices.find(i => i.orderId === base.activeOrderId)!
  assert.ok(paidInvoice)
  assert.equal(state.payments[0].invoiceId, paidInvoice.id)
  assert.equal(state.payments[0].amountPaise, 100)
})

test("a customer phone in a planned payment is always a full selector, never a suffix", () => {
  const base = createSeedState()
  assert.throws(() => preparePlan(base, [
    { tool: "payment", customer: "1234", amount: 2, method: "upi" },
  ]), /full 10-digit/)
})

test("standalone invoice documents require exact saved invoice identity", () => {
  const seed = createSeedState()
  const baseBill = seed.invoices[0]!
  const first = { ...baseBill, number: "SHOP-2026-001", customerEmail: "shopper@example.test" }
  const next = { ...baseBill, id: "another-bill", number: "NEW-2026-002" }
  const base = { ...seed, invoices: [first, next] }
  const before = structuredClone(base)
  for (const text of [
    "Download invoice shop-2026-001 as PDF",
    "Please download the PDF for bill SHOP-2026-001.",
    "बिल SHOP-२०२६-००१ का पीडीएफ डाउनलोड करो",
  ]) {
    const plan = preparePlan(base, localPlan(text)!)
    assert.equal(plan.state, base)
    assert.deepEqual(plan.effects, [{ tool: "invoice_file", invoice: first.number, mode: "pdf" }])
  }
  const draft = localPlan("Open a Gmail draft for invoice shop-2026-001")!
  assert.deepEqual(preparePlan(base, draft).effects, [{ tool: "invoice_file", invoice: first.number, mode: "email" }])
  assert.throws(() => preparePlan({ ...base, invoices: [{ ...first, customerEmail: "" }] }, draft), /Add a customer email/)
  assert.throws(() => preparePlan({ ...base, invoices: [first, { ...next, number: first.number }] }, draft), /Multiple matches/)
  assert.throws(() => preparePlan(base, localPlan("Download invoice SHOP-2026")!), /Could not find/)
  assert.equal(localPlan("Download current invoice")?.[0]?.tool, "clarify")
  assert.equal(localPlan("Download invoice SHOP-2026-001 and send it"), null)
  assert.equal(localPlan("Send invoice SHOP-2026-001 to shopper@example.test"), null)
  assert.deepEqual(base, before)
})
