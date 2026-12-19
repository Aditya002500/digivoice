import assert from "node:assert/strict"
import { test } from "node:test"
import {
  parseTrackedDeliveryVoice,
  prepareTrackedDelivery,
} from "../lib/digi-ai/tracked-delivery-voice"
import {
  actionRequestSchema,
  parseToolArguments,
} from "../lib/digi-ai/tool-schemas"

const tracking = "f7c51819-2a61-4136-9360-227aa1a44334"
const stamp = { owner: "synthetic-shop", revision: 9, snapshot: {} }
const eventAt = "2026-12-19T09:15:00.000Z"

test("tracked delivery requests use one exact order or tracking number", () => {
  assert.deepEqual(
    parseTrackedDeliveryVoice("Hey Digi, create tracking for order ORD-१०४९"),
    {
      kind: "create",
      order: "ORD-1049",
    }
  )
  assert.deepEqual(
    parseTrackedDeliveryVoice(
      "Update tracked delivery for order ORD-1049 to Out for delivery"
    ),
    {
      kind: "update",
      target: { order: "ORD-1049" },
      to: "Out for delivery",
    }
  )
  assert.deepEqual(
    parseTrackedDeliveryVoice(`Mark tracking ${tracking} as failed`),
    {
      kind: "update",
      target: { tracking },
      to: "Failed",
    }
  )
  for (const phrase of [
    "Create tracking for order 1049",
    "Create tracking for order ORD-1049 and ORD-1050",
    "Update tracked delivery for latest order to Delivered",
    "Update tracking foo to Dispatched",
    `Update tracked delivery ${tracking} to Delivered and Failed`,
  ])
    assert.equal(parseTrackedDeliveryVoice(phrase)?.kind, "invalid")
  assert.equal(
    parseTrackedDeliveryVoice("Mark order ORD-1049 as dispatched"),
    undefined
  )
  assert.equal(
    parseTrackedDeliveryVoice("Check delivery status for order ORD-1049"),
    undefined
  )
})

test("review sends a read-only exact preview, and no request is made in the demo", async () => {
  const requests: unknown[] = []
  const parsed = parseTrackedDeliveryVoice(
    "Create tracking for order ORD-1049"
  )!
  const read: typeof import("../lib/digi-ai/client").runTool = async (
    input
  ) => {
    requests.push(input)
    return {
      ok: true,
      tool: "create_delivery",
      revision: 9,
      result: { order: "ORD-1049", orderId: "exact-order-id" },
    }
  }
  assert.match(
    (
      (await prepareTrackedDelivery(parsed, false, stamp, read)) as {
        message: string
      }
    ).message,
    /signed-in shop/
  )
  assert.equal(requests.length, 0)
  const result = await prepareTrackedDelivery(parsed, true, stamp, read)
  assert.ok("proposal" in result)
  assert.deepEqual(requests, [
    {
      tool: "create_delivery",
      arguments: { order: "ORD-1049" },
      preview: true,
      expectedOwner: "synthetic-shop",
      expectedRevision: 9,
    },
  ])
  assert.deepEqual(result.proposal.arguments, {
    order: "ORD-1049",
    reviewedOrderId: "exact-order-id",
  })
  assert.match(result.preview.description, /does not contact the customer/)
})

test("update review binds the exact server stage event and rejects stale or mismatched previews", async () => {
  const parsed = parseTrackedDeliveryVoice(
    "Update tracked delivery for order ORD-1049 to Out for delivery"
  )!
  const record = {
    order: "ORD-1049",
    tracking,
    current: "Dispatched",
    eventAt,
    to: "Out for delivery",
  }
  const request =
    (revision: number, result = record) =>
    async () => ({
      ok: true as const,
      tool: "update_delivery_status" as const,
      revision,
      result,
    })
  const result = await prepareTrackedDelivery(parsed, true, stamp, request(9))
  assert.ok("proposal" in result)
  assert.deepEqual(result.proposal.arguments, {
    tracking,
    to: "Out for delivery",
    reviewedStage: "Dispatched",
    reviewedEventAt: eventAt,
  })
  assert.equal(
    result.preview.details.find((row) => row.label === "Currently")?.value,
    "Dispatched"
  )
  for (const bad of [
    request(8),
    request(9, { ...record, order: "ORD-1050" }),
    request(9, { ...record, current: "Placed" }),
    request(9, { ...record, eventAt: "unverified" }),
    request(9, { ...record, tracking: "invalid" }),
  ])
    assert.ok(
      "message" in (await prepareTrackedDelivery(parsed, true, stamp, bad))
    )
})

test("server request schema retains exact identity and transition review arguments", () => {
  assert.equal(
    actionRequestSchema.parse({
      tool: "create_delivery",
      preview: true,
      expectedOwner: null,
      expectedRevision: 9,
    }).preview,
    true
  )
  const args = {
    tracking,
    to: "Processing",
    reviewedStage: "Placed",
    reviewedEventAt: eventAt,
  }
  assert.deepEqual(parseToolArguments("update_delivery_status", args), {
    ok: true,
    data: args,
  })
  assert.equal(
    parseToolArguments("update_delivery_status", { ...args, order: "ORD-1049" })
      .ok,
    false
  )
})
