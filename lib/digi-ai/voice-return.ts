import { liveAdvanceApplications,  areUnitsCompatible, formatINR, invoiceDues, netInvoice, physicalUnits, qtyLabel, returnedPhysicalUnits, UNIT_META } from "../digivoice/billing"
import { returnLines, returnQuantity } from "../digivoice/transactions"
import { PAYMENT_METHODS, type AppState, type PaymentMethod, type Unit } from "../digivoice/types"
import { dateKeyInIst } from "./periods"
import { stripWakePhrase } from "./wake"

type ReturnOperation = {
  tool: "return_item"
  invoice: string
  product: string
  reason: string
  method: PaymentMethod
  quantity?: number
  unit?: Unit
}
const guidance = "Give one whole invoice line, exact invoice number, method, and reason. Try “Return item Basmati Rice from invoice INV-123 via cash because damaged.” For a partial return, say “Return 2 units of Basmati Rice from invoice INV-123 via cash because damaged.” Units refer to the original sold unit. No standalone refund is supported."

export function parseVoiceReturn(text: string): ReturnOperation | { message: string } | null {
  const input = stripWakePhrase(text).replace(/\s+/gu, " ").trim()
  if (!/^(?:please )?(?:return(?!\s+(?:to|back)\b)|refund)(?:\b|$)/iu.test(input)) return null
  const partial = /^(?:please )?return (\d{1,9}(?:\.\d{1,3})?) (unit|units|kg|g|litre|litres|ml|piece|pieces|packet|packets|dozen|box|boxes|bundle|bundles) of (.{1,120}?) from invoice ([\p{L}\p{N}][\p{L}\p{N}-]{0,119}) via (cash|upi|card|other) because (.{1,120})$/iu.exec(input)
  if (partial) {
    const [, value, measure, product, invoice, method, reason] = partial
    const quantity = Number(value)
    if (!(quantity > 0) || !reason.trim() || /\p{Cc}/u.test(reason)) return { message: guidance }
    const key = measure.toLowerCase()
    const unit = ({ litres: "litre", pieces: "piece", packets: "packet", boxes: "box", bundles: "bundle" } as Record<string, Unit>)[key]
      ?? (key in UNIT_META ? key as Unit : undefined)
    return { tool: "return_item", invoice, product: product.trim(), reason: reason.trim(),
      method: method.toLowerCase() as PaymentMethod, quantity, ...(unit && { unit }) }
  }
  const match = /^(?:please )?return (?:item|line) (.{1,120}?) from invoice ([\p{L}\p{N}][\p{L}\p{N}-]{0,119}) via (cash|upi|card|other) because (.{1,120})$/iu.exec(input)
  if (!match) return { message: guidance }
  const [, productLabel, invoice, methodLabel, reason] = match
  // Quantity syntax is never treated as authority to return a whole line.
  if (/^\p{N}+(?:[.,]\p{N}+)?(?:\s|(?=kg|g|gm|l|ml|pieces?|pcs?|packets?|packs?|units?))/iu.test(productLabel) ||
      /^(?:half|quarter|partial|some of|part of)\b/i.test(productLabel)) return { message: guidance }
  const method = methodLabel.toLowerCase() as PaymentMethod
  if (!PAYMENT_METHODS.includes(method) || !reason.trim() || /\p{Cc}/u.test(reason)) return { message: guidance }
  return { tool: "return_item", invoice, product: productLabel.trim(), reason: reason.trim(), method }
}

const same = (a: string, b: string) => a.trim().normalize("NFC").toLowerCase() === b.trim().normalize("NFC").toLowerCase()
function exact<T>(rows: T[], label: string) {
  if (rows.length !== 1) throw Error(rows.length ? "Multiple matches for " + label + ". No return was made." : "Could not find " + label + ". No return was made.")
  return rows[0]
}

export function prepareVoiceReturn(state: AppState, op: ReturnOperation, now = Date.now()) {
  const bill = exact(state.invoices.filter(i => same(i.number, op.invoice)), "that invoice number")
  if (state.invoices.filter(i => i.id === bill.id).length !== 1) throw Error("Multiple matches for that invoice identity.")
  const line = exact(bill.items.filter(i => same(i.name, op.product)), "that exact invoice line")
  if (bill.items.filter(i => i.id === line.id).length !== 1) throw Error("Multiple matches for that invoice line identity.")
  if (!netInvoice(bill).items.some(i => i.id === line.id)) throw Error("This invoice line was already returned.")
  const order = exact(state.orders.filter(o => o.id === bill.orderId && o.status === "FINALIZED" && o.invoiceId === bill.id), "the finalized order for this invoice")
  if (order.items.filter(i => i.id === line.id).length !== 1 ||
      !state.products.some(p => p.id === line.productId)) throw Error("The return no longer matches its sale and stock records.")
  const product = exact(state.products.filter(p => p.id === line.productId), "the original product")
  if (!areUnitsCompatible(line.unit, product.stockUnit)) throw Error("The original stock units no longer match.")
  const at = new Date(now).toISOString()
  let requested: number | undefined
  if (op.quantity === undefined) {
    const allocations = line.allocations?.filter(a => a.code && a.quantity > 0) ?? []
    if (new Set(allocations.map(a => a.code)).size !== allocations.length ||
        allocations.some(a => !product.batches?.some(b => b.code === a.code))) throw Error("Restore the original stock batches before returning this line.")
    if (returnedPhysicalUnits(bill, line.id)) throw Error("This line was partially returned. Specify the exact remaining quantity.")
  } else {
    const unit = op.unit ?? line.unit
    if (!areUnitsCompatible(unit, line.unit)) throw Error("Use a unit compatible with the original invoice line.")
    requested = physicalUnits(op.quantity, unit)
  }
  const next: AppState = requested === undefined
    ? returnLines(state, bill.id, [line.id], op.reason, op.method, { at, via: "voice" })
    : returnQuantity(state, bill.id, line.id, requested, op.reason, op.method, { at, via: "voice" })
  const credit = next.invoices.find(i => i.id === bill.id)?.credits?.at(-1)
  const due = invoiceDues(next.invoices, next.payments, liveAdvanceApplications(next)).get(bill.id)
  if (!credit || !Number.isSafeInteger(credit.amountPaise) || credit.amountPaise < 0 ||
      !Number.isSafeInteger(credit.refundPaise) || credit.refundPaise < 0 ||
      due === undefined || !Number.isSafeInteger(due)) throw Error("Could not verify the return totals.")
  const refund = credit.refundPaise > 0 ? next.payments.find(p => p.refundFor === credit.id && p.invoiceId === bill.id) : undefined
  if (credit.refundPaise > 0 && (!refund || refund.amountPaise !== -credit.refundPaise || refund.method !== op.method)) {
    throw Error("Could not verify the refund record.")
  }
  const expectedProduct = next.products.find(p => p.id === product.id)!
  const stockMovement = next.stockChanges?.at(-1)
  const after = next.invoices.find(i => i.id === bill.id)!
  const returned = returnedPhysicalUnits(after, line.id)
  const consumed = requested ?? physicalUnits(line.quantity, line.unit)
  const displayUnit = line.unit === "dozen" && consumed % 12 ? "piece" : line.unit
  const remaining = physicalUnits(line.quantity, line.unit) - returned
  const remainingUnit = line.unit === "dozen" && remaining % 12 ? "piece" : line.unit
  return {
    state: next,
    review: {
      invoiceId: bill.id, lineId: line.id, credit, refund, due, expectedTotal: netInvoice(after).totalPaise, product: expectedProduct, stockMovement,
      istDay: dateKeyInIst(at), returned,
      summary: (requested === undefined ? "Return whole line" : "Return quantity") + " · " + bill.number + " · " + line.name +
        " (" + qtyLabel(consumed / UNIT_META[displayUnit].factor, displayUnit) + ")\n" +
        (requested === undefined ? "" : "Remaining quantity " + qtyLabel(remaining / UNIT_META[remainingUnit].factor, remainingUnit) + "\n") +
        "Credit " + formatINR(credit.amountPaise) + " · Remaining due " + formatINR(due) + "\n" +
        "Refund to record " + formatINR(credit.refundPaise) + (refund ? " (" + op.method + ")" : "") +
        " · DigiVoice does not send money.",
      result: "Return recorded for " + bill.number + " · Credit " + formatINR(credit.amountPaise) +
        (refund ? " · Recorded refund " + formatINR(credit.refundPaise) : "") + ". No money was sent by DigiVoice.",
    },
  }
}

export const prepareWholeLineReturn = prepareVoiceReturn
export type VoiceReturnReview = ReturnType<typeof prepareVoiceReturn>["review"]
export function hasSavedVoiceReturn(state: AppState, review: VoiceReturnReview) {
  const bill = state.invoices.find(i => i.id === review.invoiceId)
  const credit = bill?.credits?.find(c => c.id === review.credit.id)
  const refunds = state.payments.filter(p => p.refundFor === review.credit.id)
  const product = state.products.find(p => p.id === review.product.id)
  const expectedLine = bill && netInvoice(bill).items.find(row => row.id === review.lineId)
  const order = bill && state.orders.find(row => row.id === bill.orderId && row.invoiceId === bill.id)
  const savedLine = order?.items.find(row => row.id === review.lineId)
  return Boolean(bill && credit && order?.totalPaise === review.expectedTotal &&
    expectedLine?.quantity === savedLine?.quantity && expectedLine?.unit === savedLine?.unit &&
    credit.itemIds.length === 1 && credit.itemIds[0] === review.lineId &&
    credit.amountPaise === review.credit.amountPaise && credit.refundPaise === review.credit.refundPaise &&
    credit.reason === review.credit.reason && credit.at === review.credit.at &&
    credit.quantityReturn?.baseUnits === review.credit.quantityReturn?.baseUnits &&
    credit.quantityReturn?.itemId === review.credit.quantityReturn?.itemId &&
    credit.quantityReturn?.stockUnit === review.credit.quantityReturn?.stockUnit &&
    returnedPhysicalUnits(bill, review.lineId) === review.returned &&
    invoiceDues(state.invoices, state.payments, liveAdvanceApplications(state)).get(review.invoiceId) === review.due &&
    (review.refund ? refunds.length === 1 && refunds[0].id === review.refund.id &&
      refunds[0].invoiceId === review.invoiceId && refunds[0].amountPaise === review.refund.amountPaise &&
      refunds[0].method === review.refund.method : refunds.length === 0) &&
    product && product.stock === review.product.stock && review.product.batches?.every(expected =>
      product.batches?.some(batch => batch.code === expected.code && batch.quantity === expected.quantity)) !== false &&
    review.stockMovement && state.stockChanges?.some(move =>
      move.invoiceId === review.invoiceId && move.at === review.stockMovement!.at &&
      move.productId === review.product.id && move.before === review.stockMovement!.before && move.after === review.stockMovement!.after))
}
