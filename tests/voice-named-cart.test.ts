import assert from "node:assert/strict"
import { test } from "node:test"
import { createSeedState } from "../lib/digivoice/seed"
import { localPlan } from "../lib/digi-ai/voice-routing"
import { correctNamedCartAdd } from "../lib/digi-ai/named-cart-add"
import { preparePlan } from "../lib/digi-ai/voice-executor"

test("named cart basket is reviewed atomically and preserves the active cart", () => {
  const state = createSeedState()
  const before = structuredClone(state)
  const ops = localPlan("Add 2 kg Basmati Rice and 2 packets of Amul Taaza Milk to order ORD-1049")!
  assert.equal(ops.length, 2)
  const result = preparePlan(state, ops)
  assert.deepEqual(state, before)
  assert.equal(result.state.activeOrderId, state.activeOrderId)
  assert.deepEqual(result.state.products, before.products)
  assert.deepEqual(result.state.invoices, before.invoices)
  assert.deepEqual(result.state.orders.filter(item => item.code !== "ORD-1049"), before.orders.filter(item => item.code !== "ORD-1049"))
  assert.ok(result.results.every(row => row.includes("ORD-1049")))
})

test("reject any invalid line, wrong unit or missing/closed target without partial additions", () => {
  const state = createSeedState()
  const before = structuredClone(state)
  for (const request of [
    "Add 1 kg Basmati Rice and 2 packets of Not Our Product to cart ORD-1049",
    "Add 1 kg Basmati Rice and 2 kg Amul Taaza Milk to cart ORD-1049",
    "Add 1 kg Basmati Rice to cart ORD-9999",
    "Add 1 kg Basmati Rice to cart ORD-1042",
    "Add 1 kg Basmati Rice to order 1049",
    "Add 1.1254 kg Basmati Rice to order ORD-1049",
  ]) {
    const steps = localPlan(request)!
    assert.throws(() => preparePlan(state, steps), Error, request)
    assert.deepEqual(state, before)
  }
  const hindi = localPlan("ऑर्डर ORD-१०४९ में दो किलो Basmati Rice जोड़ो")!
  assert.equal(hindi[0].tool === "cart_item" && hindi[0].quantity, 2)
})

test("voice appearance uses verified current theme for toggle, with no hidden default", () => {
  assert.deepEqual(localPlan("toggle theme", "settings", "dark"), [{ tool: "set_theme", theme: "light" }])
  assert.deepEqual(localPlan("theme badal do", "settings", "light"), [{ tool: "set_theme", theme: "dark" }])
  assert.deepEqual(localPlan("follow the system appearance"), [{ tool: "set_theme", theme: "system" }])
  assert.equal(localPlan("toggle theme")?.[0].tool, "clarify")
})


test("spoken correction changes only the matching reviewed line and commits nothing", () => {
  const steps = localPlan("Add 2 kg Basmati Rice and 2 packets Amul Taaza Milk to order ORD-1049")!
  const replaced = correctNamedCartAdd("Actually, change Basmati Rice to 3 kg", steps)
  assert.ok(Array.isArray(replaced))
  assert.equal(replaced[0].tool === "cart_item" && replaced[0].quantity, 3)
  assert.equal(replaced[1], steps[1])
  assert.equal(steps[0].tool === "cart_item" && steps[0].quantity, 2)
  assert.ok("error" in correctNamedCartAdd("Change sugar to 4 kg", steps)!)
  assert.ok("error" in correctNamedCartAdd("Change Basmati Rice to 3 kg to order ORD-1048", steps)!)
  assert.equal(correctNamedCartAdd("cancel", steps), undefined)
})
