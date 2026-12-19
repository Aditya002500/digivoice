import assert from "node:assert/strict"
import { test } from "node:test"
import { readOrderDeliveryStatus } from "../lib/digi-ai/order-delivery-status"
import { createSeedState } from "../lib/digivoice/seed"
import type { Order } from "../lib/digivoice/types"

const base = createSeedState().orders[0]
const a: Order = { ...base, code: "ORD-1049", id: "QA-1", delivery: "Dispatched" }
const b: Order = { ...base, code: "ORD-1050", id: "QA-2", delivery: "Delivered" }
const read = (text: string, orders = [a, b]) => readOrderDeliveryStatus(text, { orders })

test("exact order delivery reads distinguish a recorded stage from live tracking", () => {
  assert.match(read("Hey Digi, what is the delivery status for order ord-1049?")![0], /ORD-1049.*Dispatched.*isn't live/)
  assert.match(read("Has order ORD-1050 been delivered yet?")![0], /ORD-1050.*Delivered/)
  assert.match(read("ORD-१०४९ ka delivery status batao")![1], /ORD-1049.*Bhej/)
  assert.match(read("ऑर्डर ORD-१०४९ की डिलीवरी स्थिति बताओ")![2], /ORD-1049.*भेज/)
  assert.doesNotMatch(read("Check delivery status for order ORD-1049")![0], /Ramesh|97850/)
})

test("delivery reads fail closed for missing, partial, conflicting, duplicate and invalid records", () => {
  for (const text of ["Delivery status", "Delivery status for 1049", "Delivery status for order ORD-1049 and ORD-1050", "Delivery status for active cart"])
    assert.match(read(text)![0], /one full order number/)
  assert.match(read("Delivery status ORD-9999")![0], /No order ORD-9999/)
  assert.match(read("Delivery status ORD-1049", [a, { ...b, code: "ord-1049" }])![0], /isn't unique/)
  assert.match(read("Delivery status ORD-1049", [a, { ...b, id: a.id }])![0], /isn't unique/)
  assert.match(read("Delivery status ORD-1049", [{ ...a, delivery: undefined }])![0], /no verified delivery stage/)
  assert.match(read("Delivery status ORD-1049", [{ ...a, delivery: "constructor" as Order["delivery"] }])![0], /no verified delivery stage/)
  assert.match(read("Delivery status ORD-1049", [{ ...a, status: "CANCELLED" }])![0], /cancelled.*No active/)
})

test("delivery lookups do not claim status updates, invoice checks or general reports", () => {
  for (const text of [
    "Mark order ORD-1049 as dispatched", "Set delivery status of ORD-1049 to delivered",
    "Show pending deliveries", "Invoice status INV-20261216-0001", "Show sales today"
  ]) assert.equal(read(text), undefined)
})
