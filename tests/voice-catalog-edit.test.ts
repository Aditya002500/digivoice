import assert from "node:assert/strict"
import { test } from "node:test"
import { prepareVoiceCatalogueEdit, parseVoiceCatalogueEdit } from "../lib/digi-ai/voice-catalog-edit"
import { preparePlan } from "../lib/digi-ai/voice-executor"
import { createSeedState } from "../lib/digivoice/seed"

function plan(text: string, state = createSeedState()) {
  const edit = parseVoiceCatalogueEdit(text)
  assert.ok(edit)
  return prepareVoiceCatalogueEdit(edit, state)
}

test("catalogue voice price and category preview leave the original snapshot unmodified", () => {
  const state = createSeedState()
  const original = structuredClone(state)
  const price = preparePlan(state, plan("Hey Digi, set price of Basmati Rice to ₹125.40 per kg.", state))
  assert.equal(price.state.products.find(p => p.name === "Basmati Rice")?.pricePaise, 12540)
  const category = preparePlan(state, plan("Change category for Basmati Rice to Organic Grains", state))
  assert.equal(category.state.products.find(p => p.name === "Basmati Rice")?.category, "Organic Grains")
  assert.deepEqual(state, original)
  assert.deepEqual(price.state.orders, original.orders)
  assert.deepEqual(price.state.invoices, original.invoices)
})

test("reorder threshold respects stock units, with mixed Hindi grammar and digits", () => {
  const state = createSeedState()
  const rice = state.products.find(p => p.name === "Basmati Rice")!
  const steps = plan("Basmati Rice ka reorder level ५०० gram karo", state)
  const op = steps[0]
  assert.equal(op.tool === "edit_product" && op.exactProductId, rice.id)
  assert.equal(op.tool === "edit_product" && op.minimumStock, rice.stockUnit === "g" ? 500 : .5)
  const updated = preparePlan(state, steps).state.products.find(p => p.id === rice.id)!
  assert.equal(updated.stock, rice.stock)
  assert.equal(updated.minimumStock, rice.stockUnit === "g" ? 500 : .5)
})

test("catalogue edits reject ambiguous, inactive, fuzzy and invalid requests", () => {
  const state = createSeedState()
  const rice = state.products.find(p => p.name === "Basmati Rice")!
  const ambiguous = { ...state, products: [...state.products, { ...rice, id: "test-duplicate" }] }
  const inactive = { ...state, products: state.products.map(row => row !== rice ? row : { ...row, active: false }) }
  assert.throws(() => plan("Set price of Basmati Rice to 100", ambiguous), /ambiguous/)
  assert.throws(() => plan("Set price of Basmati Rice to 100", inactive), /inactive/)
  assert.throws(() => plan("Set price of Basmatee Ricce to 100", state), /No exact/)
  assert.throws(() => plan("Set price of Basmati Rice to 100 per gram", state), /selling price per/)
  assert.throws(() => plan("Set price of Basmati Rice to 100.123", state), /two decimal/)
  assert.throws(() => plan("Set category of Basmati Rice to Grains and then delete milk", state), /one category/)
  assert.throws(() => plan("Set reorder level of Basmati Rice to 5 packets", state), /compatible/)
  assert.throws(() => plan("Set price of Basmati Rice", state), /Name one exact/)
  assert.equal(parseVoiceCatalogueEdit("Add 2 kg Basmati Rice"), undefined)
  assert.equal(parseVoiceCatalogueEdit("Delete product Basmati Rice"), undefined)
})
