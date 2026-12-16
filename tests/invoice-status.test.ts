import assert from "node:assert/strict"
import test from "node:test"

import { resolveBrowserRead } from "../lib/digi-ai/browser-reads"
import { readStandaloneInvoiceStatus as read } from "../lib/digi-ai/invoice-status"
import { emptyState } from "../lib/digi-ai/tool-executor"
import type { AppState, Invoice, OrderItem, Payment } from "../lib/digivoice/types"

const now = "2026-12-16T04:00:00.000Z"
const code = "SHOP7-20261216-0001"
const item = (id: string, unitPricePaise: number): OrderItem => ({
  id, name: id, quantity: 1, unit: "piece", productUnit: "piece", unitPricePaise,
  discountPercent: 0, taxPercent: 5, lineTotalPaise: unitPricePaise,
})
const bill: Invoice = {
  id: "b1", number: code, orderId: "o1", customerName: "Riya", customerPhone: "9876501234",
  items: [item("rice", 10_000), item("tea", 20_000)], subtotalPaise: 30_000, discountPaise: 0,
  taxPaise: 1_500, totalPaise: 31_500, taxLabel: "Tax", taxPercent: 5, createdAt: now, emailStatus: "NOT_SENT",
}
const payment: Payment = {
  id: "p1", invoiceId: bill.id, orderId: bill.orderId, customerName: bill.customerName,
  customerPhone: bill.customerPhone, amountPaise: 7_000, method: "cash", createdVia: "manual", createdAt: now,
}
const workspace = (invoices = [bill], payments: Payment[] = []): AppState => ({
  ...emptyState(), invoices, payments,
})

test("standalone English, Hindi and Hinglish reads honor the exact saved number, even with a custom prefix", () => {
  const state = workspace()
  for (const command of [
    `Hey Digi, what is the status of invoice ${code.toLowerCase()}?`,
    `Find invoice number ${code}`,
    `Invoice number ${code} dikhao`,
    `${code} ki details`,
    `Invoice ${code} status`,
    `Is invoice ${code} paid?`,
    `How much is due on invoice ${code}?`,
    "बिल SHOP7-२०२६१२१६-०००१ की स्थिति बताइए।",
  ]) {
    const result = read(command, state)
    assert.equal(result?.invoiceId, bill.id, command)
    assert.match(result?.text[0] ?? "", /unpaid.*₹315\.00.*outstanding ₹315\.00/)
  }
  assert.match(resolveBrowserRead(`${code} ki details`, state)?.message ?? "", /Riya.*tax/)
})

test("status reflects original issue, credits, net bill, recorded receipt and exact ledger balance without mutation", () => {
  const credited = {
    ...bill, credits: [{ id: "c1", at: now, itemIds: ["rice"], amountPaise: 10_500, refundPaise: 0, reason: "Returned" }],
  }
  const sameNameOtherBill = {
    ...bill, id: "b2", number: "SHOP7-20261217-0001", orderId: "o2", customerPhone: "9123456789",
  }
  const state = workspace([credited, sameNameOtherBill], [
    payment, { ...payment, id: "p2", invoiceId: sameNameOtherBill.id, orderId: sameNameOtherBill.orderId },
  ])
  const before = structuredClone(state)
  const result = read(`Invoice status ${code}`, state)
  assert.match(result?.text[0] ?? "",
    /partially paid.*₹315\.00 including ₹15\.00 tax; credits ₹105\.00, net billed ₹210\.00, payments recorded ₹70\.00, outstanding ₹140\.00/)
  assert.deepEqual(state, before)
})

test("settled and fully returned come from the ledger and credit rows, not from email status", () => {
  const paid = workspace([bill], [{ ...payment, amountPaise: bill.totalPaise }])
  assert.match(read(`Invoice ${code} status`, paid)?.text[0] ?? "", /settled.*outstanding ₹0\.00/)
  const returned = workspace([{
    ...bill, credits: [{ id: "all", at: now, itemIds: ["rice", "tea"], amountPaise: 31_500, refundPaise: 0, reason: "Returned" }],
  }])
  assert.match(read(`Invoice ${code} status`, returned)?.text[0] ?? "", /returned in full.*net billed ₹0\.00/)
})

test("missing, partial, unknown, ambiguous, and duplicate IDs never pick a record", () => {
  const state = workspace()
  for (const command of ["Invoice status", "Find invoice number 0001", "Show invoice 20261216-0001",
    "Find invoice number SHOP7-20261216-9999", `Show invoices ${code} and SHOP7-20261216-0002`,
    `Show invoice ${code}/bad`, "बिल की स्थिति बताओ"]) {
    const answer = read(command, state)
    assert.ok(answer, command)
    assert.equal(answer?.invoiceId, undefined, command)
    assert.doesNotMatch(answer?.text[0] ?? "", /Riya|₹315/)
  }
  const duplicateNumber = workspace([bill, { ...bill, id: "b9", number: code.toLowerCase() }])
  assert.match(read(`Invoice status ${code}`, duplicateNumber)?.text[0] ?? "", /isn't unique/)
  const duplicateInternalId = workspace([bill, { ...bill, number: "SHOP7-20261216-0002" }])
  assert.match(read(`Invoice status ${code}`, duplicateInternalId)?.text[0] ?? "", /isn't unique/)
  assert.match(read(`Invoice status ${code}`, workspace([{ ...bill, totalPaise: NaN }]))?.text[0] ?? "", /couldn't verify/)
})

test("invoice status does not consume write, print, aggregate or order commands", () => {
  for (const command of [
    "Status of ORD-1042", "Show last bill", "Show invoices", "Show invoice register", "Show invoice PDF", `Print invoice ${code}`,
    `Generate invoice for ${code}`, `Record 100 cash against invoice ${code}`,
    `Show invoice ${code} and print it`, "How many bills did I generate today?",
  ]) {
    assert.equal(read(command, workspace()), undefined, command)
  }
})
