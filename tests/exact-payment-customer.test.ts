import assert from "node:assert/strict"
import test from "node:test"

import { resolveCustomer, searchCustomers } from "../lib/digi-ai/resolve"
import { applyWriteTool, emptyState } from "../lib/digi-ai/tool-executor"
import type { AppState, Invoice } from "../lib/digivoice/types"

const NOW = "2026-01-10T04:00:00.000Z"

function invoice(id: string, name: string, phone?: string): Invoice {
  return {
    id,
    number: `INV-${id}`,
    orderId: `order-${id}`,
    customerName: name,
    customerPhone: phone,
    items: [],
    subtotalPaise: 10_000,
    discountPaise: 0,
    taxPaise: 0,
    totalPaise: 10_000,
    taxLabel: "Tax",
    taxPercent: 0,
    createdAt: NOW,
    emailStatus: "NOT_SENT",
  }
}

function shop(): AppState {
  return {
    ...emptyState(),
    invoices: [
      invoice("first", "Anil Gupta", "98765 04321"),
      invoice("second", "Anil Gupta", "+91 98765 98765"),
      invoice("third", "Rina Gupta", "+91 80000 04321"),
      invoice("fourth", "Priya Joshi"),
    ],
  }
}

test("same-name billed customers remain ambiguous without a complete identifier", () => {
  const result = resolveCustomer(shop(), "Anil Gupta")
  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.code, "ambiguous")
  assert.equal(resolveCustomer(shop(), "Priya").ok, true)
  assert.equal(resolveCustomer(shop(), "riya").ok, false)
})

test("only the exact registered phone disambiguates a same-name payment", () => {
  for (const phone of ["9876598765", "+91 98765-98765", "९८७६५ ९८७६५"]) {
    const result = resolveCustomer(shop(), "Anil Gupta", phone)
    assert.equal(result.ok, true)
    if (result.ok) assert.deepEqual(result.value.invoices, ["INV-second"])
  }
  const state = shop()
  const written = applyWriteTool("record_customer_payment",
    { customer: "Anil", phone: "9876598765", amount_rupees: 5, method: "cash" }, state, NOW)
  assert.equal(written.ok, true)
  if (written.ok) {
    assert.equal(written.state.payments[0].invoiceId, "second")
    assert.equal(written.state.payments[0].customerPhone, "+91 98765 98765")
    assert.equal(written.state.payments[0].amountPaise, 500)
  }
  assert.equal(state.payments.length, 0)
  assert.equal(resolveCustomer(state, "+91 98765-98765").ok, true)
})

test("a wrong, unsupported, malformed, or suffix-only phone never falls back to a name or another account", () => {
  const state = shop()
  for (const phone of ["98765", "04321", "abc9876598765", "+44 98765 98765",
    "1234567890", "8000004321"]) {
    for (const customer of ["Anil Gupta", "Priya Joshi"]) {
      const result = applyWriteTool("record_customer_payment",
        { customer, phone, amount_rupees: 5, method: "cash" }, state, NOW)
      assert.equal(result.ok, false, `${customer}: ${phone}`)
    }
  }
  assert.equal(resolveCustomer(state, "9876598765", "9876504321").ok, false)
  assert.equal(resolveCustomer(state, "98765").ok, false)
  assert.equal(resolveCustomer(state, "Anil 98765").ok, false)
  assert.equal(state.payments.length, 0)
})

test("customer directory remains a read-only suffix search", () => {
  assert.equal(searchCustomers(shop(), "04321").length, 2)
  assert.equal(searchCustomers(shop(), "98765").length, 1)
})

test("an exact phone cannot charge a conflicting legacy account with the same stored digit key", () => {
  const base = shop()
  const state: AppState = {
    ...base,
    invoices: [...base.invoices, invoice("legacy", "Another Customer", "+44 98765 98765")],
  }
  const result = applyWriteTool("record_customer_payment",
    { customer: "Anil Gupta", phone: "9876598765", amount_rupees: 5, method: "cash" }, state, NOW)
  assert.equal(result.ok, false)
  if (!result.ok) assert.match(result.error, /conflicting phone details/)
  assert.equal(state.payments.length, 0)
})
