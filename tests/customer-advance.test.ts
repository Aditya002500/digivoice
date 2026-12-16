import assert from "node:assert/strict"
import test from "node:test"
import {
  appendCustomerAdvance, availableCustomerAdvance, parseCustomerAdvance, prepareCustomerAdvance,
} from "../lib/digi-ai/customer-advance"
import { customerKey, invoiceDues } from "../lib/digivoice/billing"
import { buildCustomerProfiles } from "../lib/digivoice/customer-360"
import { createSeedState } from "../lib/digivoice/seed"
import { collect, createInvoiceFor } from "../lib/digivoice/transactions"
import type { AppState, CustomerAdvance } from "../lib/digivoice/types"
import { validateRetail } from "../lib/server/retail-validation"

const at = "2026-12-17T04:30:00.000Z"
const id = "125d8acb-eeab-4d4e-93d0-d4a039799913"
const anotherId = "225d8acb-eeab-4d4e-93d0-d4a039799913"
const phone = "9876543210"
const other = "9876543211"
const request = `Record advance of ₹500.25 for customer phone +91 ${phone} via UPI reference test-801`
const copy = <T>(input: T): T => JSON.parse(JSON.stringify(input))
const parse = (text: string) => {
  const input = parseCustomerAdvance(text)
  assert.ok(input && !("message" in input))
  return input
}
function fixture() {
  const seed = createSeedState()
  const { state, invoice } = createInvoiceFor(seed, "ord-kavita", [], at)
  assert.ok(invoice)
  const base: AppState = { ...state, customers: [
    ...(state.customers ?? []), { name: "Test Namesake", phone }, { name: "Test Namesake", phone: other },
  ] }
  const preview = prepareCustomerAdvance(base, parse(request), id, Date.parse(at))
  return { base, preview, invoice }
}
function profile(state: AppState, target = phone) {
  return buildCustomerProfiles(state.invoices, state.payments, state.orders, state.customers)
    .find(row => row.phone === target)!
}

test("advance syntax keeps exact paise; missing or unsupported details never become an invoice payment", () => {
  assert.deepEqual(parse(request), { phone, amountPaise: 50025, method: "upi", reference: "TEST-801" })
  assert.equal(parse(request.replace("500.25", "0.01")).amountPaise, 1)
  assert.equal(parse(request.replace("500.25", "999999999.99")).amountPaise, 99999999999)
  assert.equal(parse(request.replace("UPI", "card")).method, "card")
  assert.equal(parseCustomerAdvance("Record ₹500 for invoice INV-001 via card"), null)
  for (const bad of [
    request.replace(phone, "43210"), request.replace("+91", "+44"),
    request.replace("500.25", "500.255"), request.replace("500.25", "1000000000"),
    request.replace("500.25", "0"), request.replace("UPI", "cash"),
    request.replace("test-801", "name@upi"), request.replace("test-801", ""),
    "Apply advance to invoice INV-001", "Refund an advance for this customer",
  ]) {
    assert.ok(parseCustomerAdvance(bad) && "message" in parseCustomerAdvance(bad)!, bad)
  }
})

test("records an independent liability for exact namesake, without changing invoice or sales objects", () => {
  const { base, preview } = fixture()
  assert.equal(base.customerAdvances, undefined)
  assert.equal(preview.istDay, "2026-12-17")
  assert.match(preview.summary, /₹500\.25/)
  const next = appendCustomerAdvance(base, preview.entry)
  const { customerAdvances, ...unchanged } = next
  assert.deepEqual(unchanged, base)
  assert.deepEqual(customerAdvances, [preview.entry])
  assert.equal(availableCustomerAdvance(next, profile(next)), 50025)
  assert.equal(availableCustomerAdvance(next, profile(next, other)), 0)
  assert.deepEqual(invoiceDues(next.invoices, next.payments), invoiceDues(base.invoices, base.payments))
  validateRetail(copy(next), copy(base))
  validateRetail(copy(next), copy(next))
})

test("conflicting phone identities and changed names do not inherit a balance", () => {
  const { base, preview } = fixture()
  const conflicting = { ...base, customers: [...base.customers!, { phone, name: "Not the same customer" }] }
  assert.throws(() => prepareCustomerAdvance(conflicting, parse(request), id, Date.parse(at)), /conflicting/)
  const saved = appendCustomerAdvance(base, preview.entry)
  const renamed = { ...saved, customers: saved.customers!.map(row => row.phone === phone ? { ...row, name: "Other name" } : row) }
  assert.equal(availableCustomerAdvance(renamed, profile(renamed)), 0)
  assert.throws(() => appendCustomerAdvance({ ...renamed, customerAdvances: [] }, preview.entry), /changed/)
})

test("reference cannot be reused on either ledger, including across customers", () => {
  const { base, preview, invoice } = fixture()
  const receipt = { amountPaise: 1, method: "upi" as const, reference: "TEST-801" }
  const billed = collect(base, customerKey(invoice.customerName, invoice.customerPhone), [receipt], invoice.id, "manual", at)
  assert.throws(() => appendCustomerAdvance(billed, preview.entry), /already recorded/)
  const next = appendCustomerAdvance(base, preview.entry)
  assert.throws(() => collect(next, customerKey(invoice.customerName, invoice.customerPhone), [receipt], invoice.id, "manual", at), /already recorded/)
  assert.throws(() => prepareCustomerAdvance(next, parse(request.replace(phone, other)), anotherId, Date.parse(at)), /already recorded/)
  assert.throws(() => validateRetail(copy({ ...next, payments: billed.payments }), copy(next)), /advance ledger/)
  assert.throws(() => appendCustomerAdvance(next, { ...preview.entry, reference: "DIFFERENT-008" }), /already recorded/)
})

test("server rejects forged advances, deleted receipt history, and unrelated writes in the same append", () => {
  const { base, preview } = fixture()
  const valid = appendCustomerAdvance(base, preview.entry)
  const mutations = [
    { amountPaise: 50025.1 }, { amountPaise: -1 }, { amountPaise: Number.MAX_SAFE_INTEGER },
    { method: "cash" }, { phone: other }, { customerName: "Wrong profile" },
    { phone: "9876543000" }, { receiptConfirmed: false }, { createdAt: "2026-12-17" },
    { reference: "test-801" }, { invoiceId: "forged-invoice" },
  ]
  for (const changes of mutations) {
    // Both same-name contacts are legitimate targets on their own. A mutation of
    // an already recorded identity is always prohibited.
    if (changes.phone === other) {
      const retargeted = { ...valid, customerAdvances: [{ ...preview.entry, ...changes }] }
      assert.throws(() => validateRetail(copy(retargeted), copy(valid)))
      continue
    }
    const entry = { ...preview.entry, ...changes } as CustomerAdvance
    assert.throws(() => validateRetail(copy({ ...base, customerAdvances: [entry] }), copy(base)), JSON.stringify(changes))
  }
  assert.throws(() => validateRetail(copy({ ...valid, shop: { ...valid.shop, name: "Unreviewed" } }), copy(base)))
  assert.throws(() => validateRetail(copy(base), copy(valid)))
  assert.throws(() => validateRetail(copy(valid)))
  const second = prepareCustomerAdvance(valid, parse(request.replace("test-801", "test-802")), anotherId, Date.parse(at))
  const twice = appendCustomerAdvance(valid, second.entry)
  validateRetail(copy(twice), copy(valid))
  assert.throws(() => validateRetail(copy({ ...twice, customerAdvances: [...twice.customerAdvances!].reverse() }), copy(twice)))
  assert.throws(() => validateRetail(copy(twice), copy(base)))
})
