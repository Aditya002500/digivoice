import assert from "node:assert/strict"
import test from "node:test"
import { resolveBrowserRead, resolveExactCustomerReport } from "../lib/digi-ai/browser-reads"
import { createSeedState } from "../lib/digivoice/seed"
import type { AppState } from "../lib/digivoice/types"

function fixture(): AppState {
  const state = createSeedState()
  const template = state.invoices[0]!
  const first = {
    ...template,
    id: "exact-customer-first",
    number: "INV-CUSTOMER-111",
    customerName: "Test Customer",
    customerPhone: "9100010042",
    subtotalPaise: 30000,
    discountPaise: 0,
    taxPaise: 0,
    totalPaise: 30000,
  }
  const second = {
    ...template,
    id: "exact-customer-second",
    orderId: "second-order",
    number: "INV-CUSTOMER-222",
    customerName: first.customerName,
    customerPhone: "9200010042",
    subtotalPaise: 72000,
    discountPaise: 0,
    taxPaise: 0,
    totalPaise: 72000,
  }
  return {
    ...state,
    invoices: [first, second],
    payments: [{
      ...state.payments[0]!,
      id: "exact-customer-payment",
      invoiceId: second.id,
      customerName: second.customerName,
      customerPhone: second.customerPhone,
      amountPaise: 12000,
    }],
    orders: [],
    customers: [],
  }
}

function reply(text: string, state = fixture()) {
  return resolveBrowserRead(text, state)?.message ?? ""
}

test("same full name and colliding phone suffix do not disclose invoices or amounts", () => {
  const state = fixture()
  for (const query of [
    "Show Test Customer's purchase history",
    "Dues for Test Customer",
    "Show purchase history for phone ending in 0042",
    "Show Test Customer's dues for phone ending in 0042",
  ]) {
    const message = reply(query, state)
    assert.match(message, /more than one customer|zyada customer/i, query)
    assert.doesNotMatch(message, /INV-CUSTOMER|₹|9100010042|9200010042/, query)
  }
})

test("full phone identifies precisely one history and outstanding balance", () => {
  const state = fixture()
  const original = structuredClone(state)
  const history = reply("Show purchase history for Test Customer with phone +91 92000 10042", state)
  assert.match(history, /INV-CUSTOMER-222/)
  assert.doesNotMatch(history, /INV-CUSTOMER-111|9200010042/)
  const dues = reply("Show dues for phone 9200010042", state)
  assert.match(dues, /₹600/)
  assert.doesNotMatch(dues, /₹300|₹720|9200010042/)
  assert.match(reply("Show dues for phone 9100010042", state), /₹300/)
  assert.deepEqual(state, original)
})

test("a conflicting or invalid phone never falls through to name lookup or shop totals", () => {
  const state = fixture()
  state.invoices[0].customerName = "First Buyer"
  state.invoices[1].customerName = "Second Buyer"
  state.payments[0].customerName = "Second Buyer"
  for (const query of [
    "Show purchase history for First Buyer with phone 9200010042",
    "Show dues for Unknown Buyer with phone 9200010042",
    "Show dues for First Buyer with phone 9300010000",
    "Show dues for First Buyer with phone +44 91000 10042",
    "Show dues for First Buyer with phone 9",
    "Show dues for First Buyer with phone unknown",
  ]) {
    const message = reply(query, state)
    assert.match(message, /could not match|nahi mili/i, query)
    assert.doesNotMatch(message, /₹|INV-CUSTOMER/, query)
  }
})

test("a unique read-only suffix may resolve, but a legacy truncated-key conflict does not", () => {
  const state = fixture()
  state.invoices[0].customerPhone = "9100011023"
  assert.match(reply("Dues for mobile ending in 1023", state), /₹300/)
  state.invoices[0].customerPhone = "+44 92000 10042"
  const conflict = reply("Show dues for phone 9200010042", state)
  assert.match(conflict, /more than one customer|zyada customer/i)
  assert.doesNotMatch(conflict, /₹|INV-CUSTOMER/)
})

test("the early read route handles explicit EN, Hinglish and Hindi reports without returning another identity", () => {
  const state = fixture()
  const initial = structuredClone(state)
  const dut = (query: string) => resolveExactCustomerReport(query, state)?.message ?? ""
  const history = dut("Show purchase history for Test Customer with phone +91 92000 10042")
  assert.match(history, /INV-CUSTOMER-222.*₹720\.00.*₹600\.00 due/)
  assert.doesNotMatch(history, /INV-CUSTOMER-111/)
  assert.match(dut("Test Customer ki purchase history dikhao"), /zyada customer/i)
  assert.match(dut("फोन ९२०००१००४२ का बकाया दिखाओ"), /₹600\.00 baaki/)
  assert.match(dut("How much does phone 9100010042 owe?"), /₹300/)
  assert.doesNotMatch(dut("Dues for Test Customer Senior"), /₹|INV-CUSTOMER/)
  assert.deepEqual(state, initial)
})

test("the early route stays out of writes, compound requests, invoice targets and aggregate reports", () => {
  const state = fixture()
  for (const query of [
    "Record payment for Test Customer",
    "Show purchase history for Test Customer and record a payment",
    "Show the balance for Test Customer; collect payment",
    "Show dues for Test Customer and do a refund",
    "Show balance for INV-CUSTOMER-222",
    "Show dues for SHOP-2026-001",
    "Show outstanding balances",
    "Open Invoices",
  ]) {
    assert.equal(resolveExactCustomerReport(query, state), null, query)
  }
})
