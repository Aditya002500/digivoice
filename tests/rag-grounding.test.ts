import assert from "node:assert/strict"
import test from "node:test"

import {
  answerShopQuestion,
  buildRagDocuments,
  isAnswerGrounded,
  RagError,
  ragStateFromSnapshot,
} from "../lib/digi-ai/rag"
import { createSeedState } from "../lib/digivoice/seed"

const state = ragStateFromSnapshot(createSeedState())!
const providerAnswer = (content: unknown): typeof fetch => async () =>
  Response.json({ choices: [{ message: { content } }] })

test("summary rankings use the same injected IST day as sales totals", () => {
  const sale = state.orders.find((order) => order.status === "FINALIZED" && order.items.length)!
  const earlier = {
    ...sale, id: "period-before", finalizedAt: "2027-01-06T18:15:00Z",
    items: [{ ...sale.items[0], name: "Previous-day probe" }],
  }
  const later = {
    ...sale, id: "period-after", finalizedAt: "2027-01-06T18:45:00Z",
    items: [{ ...sale.items[0], name: "Today-only probe" }],
  }
  const summary = buildRagDocuments({ ...state, orders: [earlier, later] }, Date.parse("2027-01-06T19:00:00Z"))
    .find((document) => document.id === "summary:today")!.text
  assert.match(summary, /across 1 bill/)
  assert.match(summary, /TOP PRODUCTS Today: Today-only probe/)
  assert.doesNotMatch(summary, /Previous-day probe/)
})

test("customers with the same name keep their own invoice history", () => {
  const prior = state.invoices[0]
  const a = { ...prior, id: "same-name-a", number: "INV-GROUNDING-A", customerName: "Rahul", customerPhone: "9000000001" }
  const b = { ...prior, id: "same-name-b", number: "INV-GROUNDING-B", customerName: "Rahul", customerPhone: "9000000002" }
  const docs = buildRagDocuments({ ...state, invoices: [a, b], payments: [] }).filter((doc) => doc.kind === "customer")
  assert.equal(docs.length, 2)
  for (const [current, other] of [[a, b], [b, a]]) {
    const document = docs.find((doc) => doc.text.includes(current.customerPhone))!
    assert.match(document.text, new RegExp("completed purchases: " + current.number))
    assert.doesNotMatch(document.text, new RegExp(other.number))
  }
})

test("record evidence must match a full public code and cannot justify a claimed write", () => {
  const context = "[order:ord-internal] ORDER ORD-1048 | total ₹180.00"
  assert.equal(isAnswerGrounded("Order ord-1048 total ₹180.00.", context).ok, true)
  assert.deepEqual(isAnswerGrounded("Order ORD-104 total ₹180.00.", context), { ok: false, reason: "identifier" })
  assert.deepEqual(isAnswerGrounded("Order ORD-INTERNAL total ₹180.00.", context), { ok: false, reason: "identifier" })
  assert.deepEqual(isAnswerGrounded("I’ve successfully updated order ORD-1048.", context), { ok: false, reason: "write" })
  assert.deepEqual(isAnswerGrounded("Maine cart update kar diya.", context), { ok: false, reason: "write" })
  assert.deepEqual(isAnswerGrounded("मैंने इसमें बदलाव कर दिया।", context), { ok: false, reason: "write" })
  assert.equal(isAnswerGrounded("The order was updated yesterday.", context).ok, true)
})

test("irrelevant terms abstain before provider disclosure", async () => {
  const result = await answerShopQuestion({
    state, transcript: "plumvexnium quorbatosis", apiKey: "synthetic",
    fetchImpl: async () => assert.fail("provider must not receive unrelated records"),
  })
  assert.match(result.message, /could not find/)
  assert.deepEqual(result.sources, [])
})

test("malformed and falsely successful provider messages are refused", async () => {
  const basic = { state, transcript: "Amul Curd ka price aur stock batao", apiKey: "synthetic" }
  for (const [response, code] of [[{ tool_calls: [] }, "upstream"], ["I updated the cart.", "ungrounded"]] as const) {
    await assert.rejects(() => answerShopQuestion({ ...basic, fetchImpl: providerAnswer(response) }),
      (error) => error instanceof RagError && error.code === code)
  }
})
