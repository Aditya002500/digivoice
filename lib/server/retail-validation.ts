import { appendAdvanceReversal, isAdvanceReversal, advanceLegacyCustomerKeys, appendAdvanceApplication, appendCustomerAdvance, isAdvanceApplication, isCustomerAdvance } from "../digi-ai/customer-advance"
import { dateKeyInIst } from "../digi-ai/periods"
import { isDeepStrictEqual as equal } from "node:util"
import {
  creditAdjustments,
  customerKey,
  invoiceDues,
  liveAdvanceApplications,
  netInvoice,
  UNIT_META,
} from "../digivoice/billing"
import { returnQuantity, validProduct } from "../digivoice/transactions"
import { PAYMENT_METHODS, type AppState } from "../digivoice/types"

/** Compare what PostgreSQL will actually store, omitting only independent
 * email delivery metadata (GET can reconcile it) and the caller's voice log. */
function jsonValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function committedRetailSnapshot(state: AppState) {
  const { voiceLogs: _voiceLogs, emailEvents: _emailEvents, ...retail } = state
  return jsonValue({
    ...retail,
    invoices: retail.invoices.map(({ emailStatus: _emailStatus, ...invoice }) => invoice),
  })
}

/** A quantity return is a standalone transition. The owner/revision gate runs
 * in the caller's transaction, and the stock/paise result must be reproducible
 * from the locked server snapshot, not from client-supplied movement rows. */
function validateQuantityWrite(next: AppState, prior?: AppState) {
  const previous = new Map(prior?.invoices.map(invoice => [
    invoice.id, invoice.credits?.length ?? 0,
  ]))
  const added = next.invoices.flatMap(invoice =>
    (invoice.credits ?? []).slice(previous.get(invoice.id) ?? 0).map(credit => ({ invoice, credit }))
  )
  if (!added.some(({ credit }) => credit.quantityReturn !== undefined)) return false
  const fail = (): never => { throw Error("Inconsistent quantity return") }
  if (!prior || added.length !== 1) return fail()
  const { invoice, credit } = added[0]
  const quantity = credit.quantityReturn
  if (!quantity || typeof credit.id !== "string" || !credit.id.trim() ||
      typeof credit.reason !== "string" || !credit.reason.trim() ||
      typeof credit.at !== "string" || !Number.isFinite(Date.parse(credit.at)) ||
      typeof quantity.itemId !== "string" ||
      !Number.isSafeInteger(quantity.baseUnits) || quantity.baseUnits <= 0 ||
      credit.itemIds.length !== 1 || credit.itemIds[0] !== quantity.itemId ||
      !prior.invoices.some(row => row.id === invoice.id) ||
      prior.invoices.some(row => row.credits?.some(previousCredit => previousCredit.id === credit.id))) {
    return fail()
  }

  const refunds = next.payments.filter(payment => payment.refundFor === credit.id)
  const issued = refunds[0]
  if (refunds.length > 1 || (issued && (
      issued.invoiceId !== invoice.id || typeof issued.id !== "string" || !issued.id.trim() ||
      prior.payments.some(payment => payment.id === issued.id) ||
      !PAYMENT_METHODS.includes(issued.method) ||
      (issued.createdVia !== "voice" && issued.createdVia !== "manual")
  ))) return fail()

  const expected = returnQuantity(prior, invoice.id, quantity.itemId, quantity.baseUnits,
    credit.reason, issued?.method ?? "upi", { at: credit.at, via: issued?.createdVia ?? "voice" })
  const generated = expected.invoices.find(row => row.id === invoice.id)?.credits?.at(-1)
  if (!generated || !generated.quantityReturn) return fail()
  const generatedRefund = expected.payments.find(payment => payment.refundFor === generated.id)
  if (Boolean(generatedRefund) !== Boolean(issued)) return fail()
  const canonical = {
    ...expected,
    invoices: expected.invoices.map(row => row.id === invoice.id ? {
      ...row,
      credits: [...(row.credits ?? []).slice(0, -1), { ...generated, id: credit.id }],
    } : row),
    payments: expected.payments.map(payment => generatedRefund && issued && payment.id === generatedRefund.id ? {
      ...payment,
      id: issued.id,
      refundFor: credit.id,
    } : payment),
  }
  if (!equal(committedRetailSnapshot(next), committedRetailSnapshot(canonical))) return fail()
  return true
}

/** Read and validate the append-only advance ledger on every write path,
 * including a subsequent invoice receipt or quantity return. */
function validateAdvanceWrite(next: AppState, prior?: AppState) {
  const fail = (): never => { throw Error("Inconsistent customer advance ledger") }
  if (next.customerAdvances !== undefined && !Array.isArray(next.customerAdvances)) return fail()
  const previous = prior?.customerAdvances ?? []
  const entries = next.customerAdvances ?? []
  if (!equal(entries.slice(0, previous.length), previous)) return fail()
  const invoiceIds = new Set(next.payments.map(row => row.id))
  const invoiceRefs = new Set(next.payments.map(row => row.reference?.trim().toUpperCase()))
  const ids = new Set<string>()
  const refs = new Set<string>()
  for (const entry of entries) {
    if (!isCustomerAdvance(entry) || ids.has(entry.id) || refs.has(entry.reference) ||
        invoiceIds.has(entry.id) || invoiceRefs.has(entry.reference)) return fail()
    ids.add(entry.id)
    refs.add(entry.reference)
  }
  if (entries.length === previous.length) return false
  if (!prior || entries.length !== previous.length + 1) return fail()
  const expected = appendCustomerAdvance(prior, entries[previous.length])
  if (!equal(committedRetailSnapshot(next), committedRetailSnapshot(expected))) return fail()
  return true
}

/** A reversal changes exactly one verified application without changing its original row. */
function validateReversalWrite(next: AppState, prior?: AppState) {
  const fail = (): never => { throw Error("Inconsistent advance reversal ledger") }
  if (next.customerAdvanceReversals !== undefined && !Array.isArray(next.customerAdvanceReversals)) return fail()
  const entries = next.customerAdvanceReversals ?? []
  const previous = prior?.customerAdvanceReversals ?? []
  if (!equal(entries.slice(0, previous.length), previous)) return fail()
  if (!entries.length) return false
  const applications = new Set((next.customerAdvanceApplications ?? []).map(row => row.id))
  const ids = new Set([...applications, ...next.payments.map(row => row.id), ...(next.customerAdvances ?? []).map(row => row.id)])
  const targets = new Set<string>()
  for (const row of entries) {
    if (!isAdvanceReversal(row) || ids.has(row.id) || targets.has(row.applicationId) || !applications.has(row.applicationId)) return fail()
    ids.add(row.id)
    targets.add(row.applicationId)
  }
  if (entries.length === previous.length) return false
  if (!prior || entries.length !== previous.length + 1) return fail()
  const expected = appendAdvanceReversal(prior, entries[previous.length])
  if (!equal(committedRetailSnapshot(next), committedRetailSnapshot(expected))) return fail()
  return true
}

/** Internal allocations are append-only and cannot create or stand in for a receipt. */
function validateApplicationWrite(next: AppState, prior?: AppState) {
  const fail = (): never => { throw Error("Inconsistent advance application ledger") }
  if (next.customerAdvanceApplications !== undefined && !Array.isArray(next.customerAdvanceApplications)) return fail()
  const entries = next.customerAdvanceApplications ?? []
  const previous = prior?.customerAdvanceApplications ?? []
  if (!equal(entries.slice(0, previous.length), previous)) return fail()
  if (!entries.length) return false
  const ids = new Set([
    ...next.payments.map(row => row.id),
    ...(next.customerAdvances ?? []).map(row => row.id),
  ])
  if (entries.some(row => !isAdvanceApplication(row))) return fail()
  const live = liveAdvanceApplications(next) ?? []
  const liveIds = new Set(live.map(row => row.id))
  const dues = invoiceDues(next.invoices, next.payments, live)
  const byInvoice = new Map(next.invoices.map(row => [row.id, row]))
  const priorInvoices = new Map(prior?.invoices.map(row => [row.id, row]))
  const existingPayments = new Set(prior?.payments.map(row => row.id))
  const newRefunds = new Set(next.payments.filter(row => row.refundFor && !existingPayments.has(row.id)).map(row => row.invoiceId))
  const legacyCustomers = advanceLegacyCustomerKeys(next)
  const checked = new Set<string>()
  for (const row of entries) {
    if (ids.has(row.id)) return fail()
    ids.add(row.id)
    if (!liveIds.has(row.id) || checked.has(row.invoiceId)) continue
    checked.add(row.invoiceId)
    const invoice = byInvoice.get(row.invoiceId)
    const old = priorInvoices.get(row.invoiceId)
    const remaining = dues.get(row.invoiceId)
    if (!invoice || !old || remaining === undefined || !Number.isSafeInteger(remaining) || remaining < 0 ||
        !equal(invoice.credits ?? [], old.credits ?? []) ||
        invoice.customerName !== old.customerName || invoice.customerPhone !== old.customerPhone ||
        legacyCustomers.has(customerKey(row.customerName, row.phone)) || newRefunds.has(row.invoiceId)) return fail()
  }
  if (entries.length === previous.length) return false
  if (!prior || entries.length !== previous.length + 1) return fail()
  const expected = appendAdvanceApplication(prior, entries[previous.length])
  if (!equal(committedRetailSnapshot(next), committedRetailSnapshot(expected))) return fail()
  return true
}

/** Validate append-only receipts and credit notes on optimistic snapshot saves. */
export function validateRetail(next: AppState, prior?: AppState) {
  const check = (ok: unknown) => {
    if (!ok) throw Error("Inconsistent ledger")
  }
  // Returned projections may carry authoritative line totals; they may never
  // be supplied as an issued sale, or injected into a cart to override pricing.
  check(next.invoices.every(invoice => invoice.items.every(item => item.returnTotals === undefined)))
  for (const order of next.orders) {
    if (!order.items.some(item => item.returnTotals !== undefined)) continue
    const invoice = next.invoices.find(row => row.id === order.invoiceId && row.orderId === order.id)
    check(order.status === "FINALIZED" && invoice && equal(jsonValue(netInvoice(invoice).items), jsonValue(order.items)))
  }
  if (validateReversalWrite(next, prior) || validateApplicationWrite(next, prior) || validateAdvanceWrite(next, prior) || validateQuantityWrite(next, prior)) return
  const changes = next.stockChanges ?? []
  const previous = prior?.stockChanges ?? []
  check(equal(changes.slice(0, previous.length), previous))
  check(next.products.every(validProduct))
  check(new Set(next.products.map((p) => p.id)).size === next.products.length)
  check(new Set(next.orders.map((o) => o.id)).size === next.orders.length)
  const oldPayments = new Map(prior?.payments.map((p) => [p.id, p]))
  const payments = new Map(next.payments.map((p) => [p.id, p]))
  for (const [id, p] of oldPayments) check(equal(payments.get(id), p))
  const dues = invoiceDues(next.invoices, next.payments, liveAdvanceApplications(next))
  const before = invoiceDues(prior?.invoices ?? [], prior?.payments ?? [], prior && liveAdvanceApplications(prior))
  const refs = new Map<string, string>()
  for (const p of next.payments) {
    if (p.reference) {
      const key = p.reference.trim().toUpperCase()
      check(
        p.transactionId && (!refs.has(key) || refs.get(key) === p.transactionId)
      )
      refs.set(key, p.transactionId!)
    }
    if (oldPayments.has(p.id)) continue
    if (p.method === "cash")
      check(!prior?.closings?.some((c) => c.date === dateKeyInIst(p.createdAt)))
    const i = next.invoices.find((i) => i.id === p.invoiceId)
    if (!i) throw Error("Missing invoice")
    check(
      Number.isFinite(Date.parse(p.createdAt)) &&
        i.orderId === p.orderId &&
        customerKey(i.customerName, i.customerPhone) ===
          customerKey(p.customerName, p.customerPhone)
    )
    check(
      p.refundFor
        ? i.credits?.some(
            (c) => c.id === p.refundFor && c.refundPaise === -p.amountPaise
          )
        : p.amountPaise > 0
    )
  }
  for (const c of next.closings ?? []) {
    if (!prior?.closings?.some((old) => old.date === c.date))
      check(
        c.receivedPaise ===
          next.payments
            .filter(
              (p) => p.method === "cash" && dateKeyInIst(p.createdAt) === c.date
            )
            .reduce((s, p) => s + p.amountPaise, 0)
      )
  }
  for (const i of next.invoices) {
    const old = prior?.invoices.find((b) => b.id === i.id)
    const credits = i.credits ?? []
    check(
      equal(credits.slice(0, old?.credits?.length ?? 0), old?.credits ?? [])
    )
    check(dues.get(i.id)! >= Math.min(0, before.get(i.id) ?? 0))
    if (old && credits.length === (old.credits?.length ?? 0)) {
      const original = prior?.orders.find((o) => o.id === i.orderId)
      const current = next.orders.find((o) => o.id === i.orderId)
      if (original && current)
        check(
          equal(
            {
              ...original,
              updatedAt: current.updatedAt,
              delivery: current.delivery,
            },
            { ...current, delivery: current.delivery }
          )
        )
      else check(!original)
      continue
    }
    const net = netInvoice(i)
    const order = next.orders.find((o) => o.id === i.orderId)
    check(
      order &&
        order.status === "FINALIZED" &&
        order.invoiceId === i.id &&
        equal(jsonValue(order.items), jsonValue(net.items)) &&
        order.customerName === i.customerName &&
        order.customerPhone === i.customerPhone &&
        order.finalizedAt === i.createdAt &&
        order.totalPaise === net.totalPaise &&
        order.taxPaise === net.taxPaise &&
        order.discountPaise === net.discountPaise &&
        order.subtotalPaise === net.subtotalPaise
    )
    const moves = changes
      .slice(previous.length)
      .filter((c) => c.invoiceId === i.id)
    const verifyMove = (item: (typeof i.items)[number], direction: number) => {
      const index = moves.findIndex(
        (c) =>
          c.productId === item.productId &&
          Math.abs(
            (c.after - c.before) * UNIT_META[c.unit].factor -
              direction * item.quantity * UNIT_META[item.unit].factor
          ) < 1e-5
      )
      check(index >= 0)
      moves.splice(index, 1)
    }
    if (!old) {
      check(new Set(i.items.map((item) => item.id)).size === i.items.length)
      for (const item of i.items) {
        verifyMove(item, -1)
        check(
          [item.taxPercent, item.discountPercent].every(
            (n) => Number.isFinite(n) && n >= 0 && n <= 100
          )
        )
        check(
          item.soldCostPaise === undefined ||
            (Number.isSafeInteger(item.soldCostPaise) &&
              item.soldCostPaise >= 0)
        )
      }
    }
    const creditIds = new Set<string>()
    for (const [n, { credit: c, lines, amountPaise }] of creditAdjustments(i).entries()) {
      check(
        c.id &&
          !creditIds.has(c.id) &&
          c.reason.trim() &&
          Number.isFinite(Date.parse(c.at)) &&
          c.itemIds.length > 0 &&
          amountPaise === c.amountPaise
      )
      creditIds.add(c.id)
      check(
        Number.isSafeInteger(c.refundPaise) &&
          c.refundPaise >= 0 &&
          c.refundPaise <= c.amountPaise
      )
      const refunds = next.payments.filter(
        (p) => p.invoiceId === i.id && p.refundFor === c.id
      )
      check(refunds.length === (c.refundPaise ? 1 : 0))
      if (n >= (old?.credits?.length ?? 0))
        for (const item of lines) verifyMove(item, 1)
    }
    check(!moves.length)
  }
  for (const p of next.products) {
    const entries = changes
      .slice(previous.length)
      .filter((c) => c.productId === p.id)
    const old = prior?.products.find((row) => row.id === p.id)
    let last = old?.stock ?? entries[0]?.before ?? p.stock
    for (const c of entries) {
      check(c.before === last)
      last = c.after
    }
    if (entries.length || old) check(last === p.stock)
  }
}
