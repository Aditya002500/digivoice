import { ownerAccess, inShop } from "@/lib/server/access"
import { validateRetail } from "@/lib/server/retail-validation"
import { storageFailure } from "@/lib/server/workspace"
import { normalizeAppState } from "@/lib/digivoice/normalize"
import { nextStatuses, type DeliveryRecord, type DeliveryStatus } from "@/lib/digivoice/tracking"
import type { AppState } from "@/lib/digivoice/types"
import { resolveOrder } from "@/lib/digi-ai/resolve"
import {
  applyWriteTool,
  deliveryResult,
  emptyState,
  runReadTool,
} from "@/lib/digi-ai/tool-executor"
import {
  actionRequestSchema,
  isToolName,
  isWriteTool,
  parseToolArguments,
  type ToolName,
} from "@/lib/digi-ai/tool-schemas"

const NO_STORE = { "Cache-Control": "no-store" } as const

const SNAPSHOT_WRITES = new Set<ToolName>([
  "add_priority_item",
  "update_inventory",
  "generate_bill",
  "record_customer_payment",
])

function failure(
  tool: string,
  error: string,
  status: number,
  extra: Record<string, unknown> = {}
) {
  return Response.json(
    { ok: false, tool, error, ...extra },
    { status, headers: NO_STORE }
  )
}

function conflict(revision: number) {
  return failure(
    "",
    "Another device or tab saved changes first. Refresh the shop and ask again.",
    409,
    { code: "revision_conflict", revision }
  )
}

/**
 * Authenticated, allowlisted tool endpoint for Digi AI.
 *
 * Reads run immediately. Writes need `confirmed: true` and, for shop-data
 * writes, the workspace revision the user just saw. Nothing from the local
 * engine is trusted: tool names and arguments are re-validated here.
 */
export async function POST(request: Request) {
  const owner = await ownerAccess(request)
  if (owner instanceof Response) return owner

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== "object") {
    return failure("", "Send a tool request.", 400)
  }
  const parsed = actionRequestSchema.safeParse(body)
  if (!parsed.success) {
    return failure("", "The tool request is not valid.", 400)
  }
  const { tool, arguments: rawArguments, confirmed, preview, expectedRevision, expectedOwner } =
    parsed.data

  if (!isToolName(tool)) {
    return failure(tool, "That action is not part of the approved shop tools.", 400)
  }

  const argsResult = parseToolArguments(tool, rawArguments)
  if (!argsResult.ok) {
    return failure(tool, argsResult.error, 422)
  }
  const args = argsResult.data as Record<string, unknown>
  const write = isWriteTool(tool)
  const snapshotWrite = SNAPSHOT_WRITES.has(tool)
  if (preview && (confirmed || !["create_delivery", "update_delivery_status"].includes(tool))) {
    return failure(tool, "That delivery preview is not available.", 400)
  }
  const mutate = write && !preview

  if (mutate && confirmed !== true) {
    return failure(tool, "This action needs explicit confirmation.", 400, {
      code: "confirmation_required",
    })
  }
  if (write && expectedRevision === undefined) {
    return failure(tool, "The shop revision is required for this action.", 400)
  }
  if (write && (owner ?? null) !== (expectedOwner ?? null)) {
    return failure(tool, "The signed-in shop changed. Reload and review the action again.", 409, {
      code: "revision_conflict",
    })
  }

  return inShop(owner, async (sql) => {
    // Serialize writes to this workspace with the normal snapshot saver. In
    // particular, delivery creation must resolve its target against the
    // reviewed snapshot, not a concurrently changed set of orders.
    const [row] = mutate
      ? await sql`SELECT revision, snapshot FROM digivoice_workspace WHERE id = 1 FOR UPDATE`
      : await sql`SELECT revision, snapshot FROM digivoice_workspace WHERE id = 1`
    const revision: number = row?.revision ?? 0
    if (write && expectedRevision !== revision) return conflict(revision)
    const state = normalizeAppState(
      (row?.snapshot as AppState | undefined) ?? emptyState()
    )
    if (!write) {
      const deliveries = (await sql`
        SELECT tracking, order_id, history FROM deliveries ORDER BY tracking
      `) as unknown as DeliveryRecord[]
      const result = runReadTool(tool, args, { state, deliveries })
      return Response.json(
        { ok: true, tool, result, revision },
        { headers: NO_STORE }
      )
    }

    if (tool === "create_delivery") {
      const strict = Boolean(preview || args.reviewedOrderId)
      let order
      if (strict) {
        const code = String(args.order).toUpperCase()
        const matches = /^ORD-[0-9]{4,12}$/.test(code)
          ? state.orders.filter(entry => entry.code.toUpperCase() === code)
          : []
        if (matches.length !== 1 ||
            state.orders.filter(entry => entry.id === matches[0].id).length !== 1) {
          return failure(tool, "Give one unique full order number from this shop.", 404)
        }
        order = matches[0]
        if (args.reviewedOrderId && args.reviewedOrderId !== order.id) return conflict(revision)
      } else {
        const orderResult = resolveOrder(state, String(args.order))
        if (!orderResult.ok) {
          return failure(tool, orderResult.message, 404, { code: orderResult.code })
        }
        order = orderResult.value
      }
      if (!row || order.status !== "FINALIZED") {
        return failure(tool, "Save and finalize the bill before creating a delivery.", 409)
      }
      if (preview) {
        const [existing] = await sql`SELECT tracking FROM deliveries WHERE order_id = ${order.id}`
        if (existing) return failure(tool, "This order already has tracking. No new tracking was created.", 409)
        return Response.json({ ok: true, tool, revision, result: { order: order.code, orderId: order.id } }, { headers: NO_STORE })
      }
      const [created] = (await sql`
        INSERT INTO deliveries(order_id) VALUES (${order.id})
        ON CONFLICT DO NOTHING
        RETURNING tracking, order_id, history
      `) as unknown as DeliveryRecord[]
      if (!created && strict) return failure(tool, "Tracking already exists. Review the delivery again.", 409)
      const record = created ?? ((await sql`
        SELECT tracking, order_id, history FROM deliveries WHERE order_id = ${order.id}
      `) as unknown as DeliveryRecord[])[0]
      if (!record) return failure(tool, "The delivery could not be created.", 503)
      return Response.json(
        {
          ok: true,
          tool,
          result: deliveryResult(record, order),
          revision,
        },
        { headers: NO_STORE }
      )
    }

    if (tool === "update_delivery_status") {
      const to = String(args.to)
      if (args.order && !preview) return failure(tool, "Review this delivery before updating it by order number.", 400)
      const orderSelector = args.order
        ? state.orders.filter(entry => entry.code.toUpperCase() === String(args.order).toUpperCase())
        : null
      if (orderSelector && (orderSelector.length !== 1 ||
          state.orders.filter(entry => entry.id === orderSelector[0].id).length !== 1)) {
        return failure(tool, "Give one unique full order number from this shop.", 404)
      }
      const records = (orderSelector ? await sql`
        SELECT tracking, order_id, history FROM deliveries WHERE order_id = ${orderSelector[0].id}
      ` : await sql`
        SELECT tracking, order_id, history FROM deliveries WHERE tracking = ${String(args.tracking)}::uuid
      `) as unknown as DeliveryRecord[]
      const [record] = records
      const tracking = record?.tracking
      if (!record || !tracking || records.length !== 1) {
        return failure(tool, "No unique delivery found for that order or tracking number.", 404, {
          code: "not_found",
        })
      }
      const latest = record.history.at(-1)
      const current = latest?.status ?? "Placed"
      const hasReview = args.reviewedStage !== undefined || args.reviewedEventAt !== undefined
      if (hasReview && (args.reviewedStage !== current || !args.reviewedEventAt || args.reviewedEventAt !== latest?.at)) {
        return failure(tool, "Delivery changed since review. Look it up again.", 409)
      }
      if (!nextStatuses(current).includes(to as DeliveryStatus)) {
        return failure(
          tool,
          `This delivery cannot move from ${current} to ${to}.`,
          409
        )
      }
      if (preview) {
        const order = state.orders.find(entry => entry.id === record.order_id)
        if (!row || !latest?.at || !order) {
          return failure(tool, "This delivery could not be verified against a saved order.", 409)
        }
        return Response.json({
          ok: true, tool, revision,
          result: { tracking: record.tracking, order: order.code, current, eventAt: latest.at, to },
        }, { headers: NO_STORE })
      }
      const [updated] = (await sql`
        UPDATE deliveries
        SET history = history || jsonb_build_array(
          jsonb_build_object('status', ${to}::text, 'at', now())
        )
        WHERE tracking = ${tracking}::uuid
          AND history->-1->>'status' = ${current}
          AND history->-1->>'at' = ${latest?.at ?? ''}
        RETURNING tracking, order_id, history
      `) as unknown as DeliveryRecord[]
      if (!updated) {
        return failure(
          tool,
          "Delivery changed while confirming. Look it up again.",
          409
        )
      }
      const order = state.orders.find((entry) => entry.id === updated.order_id)
      return Response.json(
        {
          ok: true,
          tool,
          result: deliveryResult(updated, order),
          revision,
        },
        { headers: NO_STORE }
      )
    }

    if (!snapshotWrite) {
      return failure(tool, "That write tool is not implemented.", 400)
    }
    const outcome = applyWriteTool(tool, args, state, new Date().toISOString())
    if (!outcome.ok) {
      const status =
        outcome.code === "not_found"
          ? 404
          : outcome.code === "ambiguous"
            ? 409
            : 422
      return failure(tool, outcome.error, status, {
        code: outcome.code,
        ...(outcome.candidates ? { candidates: outcome.candidates } : {}),
      })
    }

    const next = outcome.state
    if (state.products.length || (state.stockChanges?.length ?? 0) > 0 || (state.customerAdvances?.length ?? 0) > 0 || (state.customerAdvanceApplications?.length ?? 0) > 0) {
      validateRetail(next, state)
    }
    const saved =
      revision === 0
        ? await sql`
            INSERT INTO digivoice_workspace (id, revision, snapshot)
            VALUES (1, 1, ${sql.json(next)})
            ON CONFLICT DO NOTHING
            RETURNING revision
          `
        : await sql`
            UPDATE digivoice_workspace
            SET snapshot = ${sql.json(next)}, revision = revision + 1
            WHERE id = 1 AND revision = ${revision}
            RETURNING revision
          `
    if (!saved.length) return conflict(revision)

    return Response.json(
      {
        ok: true,
        tool,
        result: outcome.result,
        revision: saved[0].revision,
        snapshot: next,
      },
      { headers: NO_STORE }
    )
  }, mutate).catch(storageFailure)
}
