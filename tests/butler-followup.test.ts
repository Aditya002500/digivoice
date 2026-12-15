import assert from "node:assert/strict"
import test from "node:test"
import { planButlerTurn } from "../lib/digi-ai/butler-turn"
import { BUTLER_CONTEXT_TTL_MS, type ButlerContext } from "../lib/digi-ai/butler-context"
import { emptyState } from "../lib/digi-ai/tool-executor"
import { createSeedState } from "../lib/digivoice/seed"
import type { AppState, Order, OrderItem } from "../lib/digivoice/types"

const now = Date.parse("2026-12-15T14:40:00Z")
const at = new Date(now).toISOString()
const products = createSeedState().products
const rice: OrderItem = {
  id: "rice-line",
  productId: "p-basmati",
  name: "Basmati Rice",
  quantity: 2,
  unit: "kg",
  productUnit: "kg",
  unitPricePaise: 10_000,
  costPaise: 6_000,
  discountPercent: 5,
  taxPercent: 0,
  lineTotalPaise: 19_000,
}
const sugar: OrderItem = {
  ...rice,
  id: "sugar-line",
  productId: "p-sugar",
  name: "Sugar",
  quantity: 4,
}
function order(id: string, customerName: string, items: OrderItem[], status: Order["status"] = "DRAFT"): Order {
  return {
    id, code: id.toUpperCase(), customerName, status, items,
    history: [], createdAt: at, updatedAt: at, priority: "NORMAL",
    totalPaise: 0, subtotalPaise: 0, discountPaise: 0, taxPaise: 0,
  }
}

const rahul = order("rahul-cart", "Rahul", [rice, sugar])
const sunita = order("sunita-cart", "Sunita", [{ ...rice, id: "sunita-rice-line" }])
const shop: AppState = { ...emptyState(), products, orders: [rahul, sunita], activeOrderId: rahul.id }
const riceContext: ButlerContext = {
  at: now - 1000,
  language: "en",
  cartId: rahul.id,
  cartProductId: rice.productId,
  productId: sugar.productId, // The last catalogue lookup must not replace cart focus.
}

function expected(quantity: number) {
  return { type: "quantity", orderId: rahul.id, itemId: rice.id, quantity }
}

function turn(text: string, state = shop, context: ButlerContext | undefined = riceContext) {
  const planned = planButlerTurn(text, state, context, now)
  assert.ok(planned, text)
  return planned
}

test("contextual addition increments exactly the remembered line in English, Hindi and Hinglish", () => {
  for (const [phrase, next] of [
    ["Add another 3 kg.", 5],
    ["Add another 3kg.", 5],
    ["Add two hundred grams more.", 2.2],
    ["Add another 1/2 kg.", 2.5],
    ["do kilo aur dalo", 4],
    ["३ किलो और जोड़ो", 5],
    ["तीन किलो और जोड़ो", 5],
  ] as const) {
    assert.deepEqual(turn(phrase).action, expected(next), phrase)
  }
})

test("contextual remove clears only the matching line or subtracts the requested compatible quantity", () => {
  assert.deepEqual(turn("Remove that item.").action, expected(0))
  assert.deepEqual(turn("Remove 500 grams of that item.").action, expected(1.5))
  assert.deepEqual(turn("Decrease that item by half kg.").action, expected(1.5))
  assert.deepEqual(turn("इसे हटाओ").action, expected(0))
})

test("spoken replacement is absolute while bare half halves the old amount", () => {
  assert.deepEqual(turn("Make it two hundred grams.").action, expected(0.2))
  assert.deepEqual(turn("Make it half kg.").action, expected(0.5))
  assert.deepEqual(turn("Make it half.").action, expected(1))
  assert.deepEqual(turn("इसे ३ किलो कर दो").action, expected(3))
  assert.deepEqual(turn("Change it to 1/2 kg.").action, expected(0.5))
})

test("missing, stale or mismatched cart context does not fall back to inventory, the last line, or another cart", () => {
  for (const phrase of ["Add another 3 kg", "Remove that item", "Make it 5 kg", "Double it"]) {
    assert.equal(turn(phrase, shop, { ...riceContext, cartProductId: undefined }).action, undefined, phrase)
    assert.equal(turn(phrase, shop, { ...riceContext, at: now - BUTLER_CONTEXT_TTL_MS }).action, undefined, phrase)
    assert.equal(turn(phrase, { ...shop, activeOrderId: sunita.id }).action, undefined, phrase)
    assert.equal(turn(phrase, { ...shop, orders: [{ ...rahul, items: [sugar] }, sunita] }).action, undefined, phrase)
  }
  assert.equal(planButlerTurn("Add another 3 kg", shop, undefined, now)?.action, undefined)
  assert.equal(planButlerTurn("Remove that item", shop, undefined, now)?.action, undefined)
  assert.equal(turn("Remove nonexistentwidget").action, undefined)
  assert.equal(turn("Remove mice").action, undefined)
  assert.equal(turn("Remove a few kg rice").action, undefined)
  assert.equal(turn("Remove some rice").action, undefined)
  assert.deepEqual(turn("Remove all the rice").action, expected(0))
  assert.equal(turn("Remove that item from Sunita's cart").action, undefined)
})

test("duplicate cart or product lines never receive a guessed edit", () => {
  const duplicate = { ...shop, orders: [rahul, order("rahul-second", "Rahul", [rice]), sunita] }
  const ambiguous = turn("Remove rice from Rahul's cart", duplicate)
  assert.equal(ambiguous.action, undefined)
  assert.equal(ambiguous.entries?.length, 2)
  const duplicateLine = { ...shop, orders: [{ ...rahul, items: [rice, { ...rice, id: "old-rice-line" }, sugar] }, sunita] }
  assert.equal(turn("Add another 3 kg", duplicateLine).action, undefined)
  assert.equal(turn("Remove that item", duplicateLine).action, undefined)
})

test("uneditable carts, negative/invalid quantities, incompatible units and excessive removal emit no action", () => {
  for (const phrase of [
    "Add another -3 kg", "Add another 0 kg", "Add another 1/0 kg",
    "Add another 3 litres", "Remove 3 kg of that item", "Remove -1 kg of that item",
    "Remove 1/0 kg of that item", "Make it 1/0 kg",
  ]) assert.equal(turn(phrase).action, undefined, phrase)
  const locked = { ...shop, orders: [{ ...rahul, status: "READY" as const }, sunita] }
  assert.equal(turn("Double it", locked).action, undefined)
  assert.equal(turn("Remove that item", locked).action, undefined)
})


test("a contextual increment is withheld when current stock is insufficient or the product is disabled", () => {
  const depleted = { ...shop, products: products.map((p) => p.id === rice.productId ? { ...p, stock: 3 } : p) }
  const planned = turn("Add another 2 kg", depleted)
  assert.equal(planned.action, undefined)
  assert.match(planned.message, /stock/i)
  const inactive = { ...shop, products: products.map((p) => p.id === rice.productId ? { ...p, active: false } : p) }
  assert.equal(turn("Add another 1 kg", inactive).action, undefined)
})
