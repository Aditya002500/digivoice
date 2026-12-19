import { runTool } from "./client"
import type { ProposalCopy } from "./confirmation"
import type { ToolProposal } from "./types"
import type { WorkspaceStamp } from "./workspace-review"
import { stripWakePhrase } from "./wake"
import {
  deliverySteps,
  nextStatuses,
  type DeliveryStatus,
} from "../digivoice/tracking"

const orderCode = /^ORD-[0-9]{4,12}$/u
const trackingCode = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
const statuses: DeliveryStatus[] = [...deliverySteps, "Cancelled", "Failed"]
const writes = statuses.filter((stage) => stage !== "Placed")

type Parsed =
  | { kind: "invalid"; message: string }
  | { kind: "create"; order: string }
  | {
      kind: "update"
      target: { tracking: string } | { order: string }
      to: DeliveryStatus
    }

export function parseTrackedDeliveryVoice(raw: string): Parsed | undefined {
  if (raw.length > 320) return undefined
  const text = stripWakePhrase(raw)
    .trim()
    .normalize("NFC")
    .replace(/[०-९]/gu, (digit) => String(digit.charCodeAt(0) - 0x966))
    .replace(/[?!।.]+$/u, "")
    .replace(/\s+/gu, " ")
    .trim()
  const create =
    /^(?:create|start|set up) (?:a )?(?:tracked delivery|delivery tracking|tracking|delivery)(?: for (?:order )?(.*))?$/iu.exec(
      text
    ) ??
    /^(.+) (?:ki delivery tracking|ka tracking) (?:banao|shuru karo)$/iu.exec(
      text
    ) ??
    /^ऑर्डर (.+) की डिलीवरी ट्रैकिंग (?:बनाओ|बनाएँ|शुरू करो)$/u.exec(text)
  if (create) {
    const order = (create[1] ?? "").toUpperCase()
    return orderCode.test(order)
      ? { kind: "create", order }
      : {
          kind: "invalid",
          message:
            "Give one full order number, for example: Create tracking for order ORD-1049.",
        }
  }
  const update =
    /^(?:update|set|change|mark) (?:the )?(?:tracked delivery|delivery tracking|tracking)(?: number)?(?: (.*?))? (?:to|as) (.+)$/iu.exec(
      text
    ) ??
    /^(.+) (?:ki delivery tracking|ka tracking status) (.+) (?:karo|kar do)$/iu.exec(
      text
    )
  if (update) {
    const identifier = (update[1] ?? "").replace(/^(?:for )?order /iu, "")
    const target = orderCode.test(identifier.toUpperCase())
      ? { order: identifier.toUpperCase() }
      : trackingCode.test(identifier)
        ? { tracking: identifier.toLowerCase() }
        : undefined
    const to = writes.find(
      (stage) => stage.toLowerCase() === update[2].toLowerCase()
    )
    return target && to
      ? { kind: "update", target, to }
      : {
          kind: "invalid",
          message:
            "Give one full order or tracking number and one stage: Processing, Dispatched, Out for delivery, Delivered, Failed, or Cancelled.",
        }
  }
  if (
    /^(?:update|set|change|mark) (?:the )?(?:tracked delivery|delivery tracking|tracking)(?: number)?(?: |$)/iu.test(
      text
    )
  )
    return {
      kind: "invalid",
      message:
        "Give the full order or tracking number and new stage, for example: Update tracked delivery for order ORD-1049 to Dispatched.",
    }
}

type Prepared =
  { message: string } | { proposal: ToolProposal; preview: ProposalCopy }

export async function prepareTrackedDelivery(
  parsed: Parsed,
  shared: boolean,
  reviewed: WorkspaceStamp<unknown>,
  request = runTool
): Promise<Prepared> {
  if (parsed.kind === "invalid") return { message: parsed.message }
  if (!shared)
    return {
      message:
        "Durable delivery tracking needs a signed-in shop workspace. The demo does not create or update tracking records.",
    }

  const tool =
    parsed.kind === "create" ? "create_delivery" : "update_delivery_status"
  const args =
    parsed.kind === "create"
      ? { order: parsed.order }
      : { ...parsed.target, to: parsed.to }
  const response = await request({
    tool,
    arguments: args,
    preview: true,
    expectedOwner: reviewed.owner,
    expectedRevision: reviewed.revision,
  })
  if (!response.ok) return { message: response.error }
  const fail = {
    message:
      "The shop could not verify this exact delivery target. No change was sent.",
  }
  if (response.tool !== tool || response.revision !== reviewed.revision)
    return fail
  const record = response.result
  const order = record.order
  if (typeof order !== "string" || !orderCode.test(order.toUpperCase()))
    return fail

  if (parsed.kind === "create") {
    if (
      order.toUpperCase() !== parsed.order ||
      typeof record.orderId !== "string" ||
      !record.orderId
    )
      return fail
    return {
      proposal: {
        id: `tracked-delivery-create:${parsed.order}`,
        name: tool,
        arguments: { ...args, reviewedOrderId: record.orderId },
      },
      preview: {
        title: "Create delivery tracking?",
        description:
          "This creates a tracking record for this finalized order. It does not contact the customer or dispatch anything.",
        details: [
          { label: "Order", value: order },
          { label: "First stage", value: "Placed" },
        ],
        confirmLabel: "Create tracking",
        destructive: false,
      },
    }
  }
  const current = statuses.find((stage) => stage === record.current)
  if (
    typeof record.tracking !== "string" ||
    !trackingCode.test(record.tracking) ||
    ("tracking" in parsed.target &&
      record.tracking.toLowerCase() !== parsed.target.tracking) ||
    ("order" in parsed.target && order.toUpperCase() !== parsed.target.order) ||
    parsed.to !== record.to ||
    !current ||
    !nextStatuses(current).includes(parsed.to) ||
    typeof record.eventAt !== "string" ||
    !Number.isFinite(Date.parse(record.eventAt))
  )
    return fail
  const tracking = record.tracking.toLowerCase()
  return {
    proposal: {
      id: `tracked-delivery-update:${tracking}`,
      name: tool,
      arguments: {
        tracking,
        to: parsed.to,
        reviewedStage: current,
        reviewedEventAt: record.eventAt,
      },
    },
    preview: {
      title: `Move delivery to ${parsed.to}?`,
      description:
        "This records a stage in DigiVoice. It does not call the carrier or send a message.",
      details: [
        { label: "Order", value: order },
        { label: "Tracking", value: tracking },
        { label: "Currently", value: current },
        { label: "New stage", value: parsed.to },
      ],
      confirmLabel: "Update delivery",
      destructive: ["Cancelled", "Failed"].includes(parsed.to),
    },
  }
}
