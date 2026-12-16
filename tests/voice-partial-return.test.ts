import assert from "node:assert/strict"
import test from "node:test"
import { parseVoiceReturn, prepareVoiceReturn, hasSavedVoiceReturn } from "../lib/digi-ai/voice-return"
import { billedLine, creditAdjustments, invoiceDues, netInvoice } from "../lib/digivoice/billing"
import { createSeedState } from "../lib/digivoice/seed"
import { batchChange, createInvoiceFor, returnLines, returnQuantity } from "../lib/digivoice/transactions"
import type { AppState, Invoice } from "../lib/digivoice/types"
import { validateRetail } from "../lib/server/retail-validation"

const at = "2026-12-17T04:30:00.000Z"
const before = "2026-12-17T04:29:00.000Z"
const copy = <T>(input: T): T => JSON.parse(JSON.stringify(input))
function fixture() {
  const seed = createSeedState()
  const stock = batchChange(batchChange(seed, "p-milk", {
    code: "A", made: "2026-01-01", expiry: "2099-01-01", quantity: 3, costPaise: 1500,
  }), "p-milk", {
    code: "B", made: "2026-01-01", expiry: "2098-01-01", quantity: 2, costPaise: 1800,
  })
  const { state, invoice } = createInvoiceFor(stock, "ord-kavita", [{ amountPaise: 25000, method: "upi" }], before)
  assert.ok(invoice)
  const milk = invoice.items.find(item => item.productId === "p-milk")!
  return { state, invoice, milk }
}
const execute = (state: AppState, invoice: Invoice, lineId: string, units: number) =>
  returnQuantity(state, invoice.id, lineId, units, "Damaged packaging", "upi", { at, via: "voice" })

test("repeated quantity returns credit exact paise, preserve issued invoice and restore original lots once", () => {
  const { state, invoice, milk } = fixture()
  assert.equal(milk.quantity, 4)
  let prior = state
  const expected = [[2, 6300, 2530, 57, 2, 1], [1, 3150, 3150, 58, 2, 2], [1, 3150, 3150, 59, 2, 3]]
  for (const [units, amount, refund, stock, b, a] of expected) {
    const next = execute(prior, invoice, milk.id, units)
    const bill = next.invoices.find(row => row.id === invoice.id)!
    const credit = bill.credits!.at(-1)!
    assert.deepEqual(credit.quantityReturn, { itemId: milk.id, baseUnits: units, stockUnit: "packet" })
    assert.equal(credit.amountPaise, amount)
    assert.equal(credit.refundPaise, refund)
    assert.equal(next.payments[0].amountPaise, -refund)
    assert.equal(invoiceDues(next.invoices, next.payments).get(invoice.id), 0)
    const product = next.products.find(row => row.id === "p-milk")!
    assert.equal(product.stock, stock)
    assert.deepEqual(product.batches?.map(row => [row.code, row.quantity]), [["B", b], ["A", a]])
    const { credits: _, ...original } = bill
    assert.deepEqual(original, invoice)
    validateRetail(copy(next), copy(prior))
    validateRetail(copy(next), copy(next))
    prior = next
  }
  const final = netInvoice(prior.invoices.find(row => row.id === invoice.id)!)
  assert.equal(final.totalPaise, 16170)
  assert.equal(final.items.some(item => item.id === milk.id), false)
  assert.throws(() => execute(prior, invoice, milk.id, 1), /already returned/)
})

test("quantity is explicit and bounded; partial status never falls into a legacy whole-line return", () => {
  const { state, invoice, milk } = fixture()
  const command = "Hello"
  assert.equal(parseVoiceReturn(command), null)
  const assignment = parseVoiceReturn("Return 2 units of " + milk.name + " from invoice " + invoice.number + " via upi because damaged")
  assert.ok(assignment && !("message" in assignment))
  const prepared = prepareVoiceReturn(state, assignment, Date.parse(at))
  assert.match(prepared.review.summary, /Return quantity.*2 packet/u)
  assert.ok(hasSavedVoiceReturn(prepared.state, prepared.review))
  assert.throws(() => execute(prepared.state, invoice, milk.id, 3), /Only 2 packet remains/)
  assert.throws(() => returnLines(prepared.state, invoice.id, [milk.id], "damage", "upi"), /partially returned/)
  assert.throws(() => prepareVoiceReturn(state, { ...assignment, unit: "kg" }, Date.parse(at)), /compatible/)
  const old = copy(state)
  const oldLine = old.invoices.find(row => row.id === invoice.id)!.items.find(row => row.id === milk.id)!
  delete oldLine.allocationStockUnit
  for (const lot of oldLine.allocations ?? []) { delete lot.made; delete lot.expiry }
  assert.throws(() => execute(old, invoice, milk.id, 1), /original stock batch/)
})

test("server replays the exact credit, remaining stock and refund from the saved snapshot", () => {
  const { state, invoice, milk } = fixture()
  const clean = execute(state, invoice, milk.id, 2)
  const corrupt = (tamper: (s: AppState) => void) => {
    const forged = copy(clean)
    tamper(forged)
    assert.throws(() => validateRetail(forged, copy(state)))
  }
  corrupt(s => { s.invoices.find(row => row.id === invoice.id)!.credits![0].amountPaise += 1 })
  corrupt(s => { s.invoices.find(row => row.id === invoice.id)!.credits![0].quantityReturn!.baseUnits = 3 })
  corrupt(s => { s.payments[0].refundFor = "different-credit" })
  corrupt(s => { s.products.find(row => row.id === "p-milk")!.batches![0].quantity -= 1 })
  corrupt(s => { s.orders.find(row => row.id === invoice.orderId)!.totalPaise += 1 })
})

test("fixed discount and tax rounding telescope across repeated partial credits", () => {
  const { invoice, milk } = fixture()
  const line = { ...milk, quantity: 3, unit: "piece", productUnit: "piece", unitPricePaise: 1,
    lineTotalPaise: 3, fixedDiscountPaise: 1, billDiscountPercent: 0, discountPercent: 0, taxPercent: 25,
    allocationStockUnit: "piece", allocations: [{ quantity: 3, costPaise: 1 }], soldCostPaise: 3,
  } as const
  const sale: Invoice = { ...invoice, items: [{ ...line, allocations: [...line.allocations] }],
    subtotalPaise: 3, discountPaise: 1, taxPaise: 1, totalPaise: 3, credits: [] }
  let remaining = 3
  for (let i = 1; i <= 3; i++) {
    sale.credits!.push({ id: "q" + i, at, reason: "Test round-off", amountPaise: 0, refundPaise: 0,
      itemIds: [milk.id], quantityReturn: { itemId: milk.id, baseUnits: 1, stockUnit: "piece" } })
    const net = netInvoice(sale)
    const amount = creditAdjustments(sale).at(-1)!.amountPaise
    assert.ok(amount >= 0)
    assert.equal(remaining - amount, net.totalPaise)
    if (net.items[0]) assert.equal(billedLine(net.items[0]), net.totalPaise)
    remaining = net.totalPaise
  }
  assert.equal(remaining, 0)
  assert.equal(creditAdjustments(sale).reduce((total, credit) => total + credit.amountPaise, 0), 3)
})

test("an existing whole-line credit and new quantity credits coexist without changing the original invoice", () => {
  const { state, invoice, milk } = fixture()
  const bread = invoice.items.find(item => item.productId === "p-bread")!
  const legacy = returnLines(state, invoice.id, [bread.id], "Full bread return", "upi", { at, via: "voice" })
  const partial = execute(legacy, invoice, milk.id, 2)
  validateRetail(copy(legacy), copy(state))
  validateRetail(copy(partial), copy(legacy))
  const updated = partial.invoices.find(row => row.id === invoice.id)!
  assert.equal(updated.credits?.length, 2)
  assert.deepEqual(updated.credits?.[0], legacy.invoices.find(row => row.id === invoice.id)!.credits?.[0])
  assert.equal(netInvoice(updated).items.find(row => row.id === milk.id)?.quantity, 2)
  assert.deepEqual(updated.items, invoice.items)
})
