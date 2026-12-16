import { customerKey, formatINR, invoiceDues, liveAdvanceApplications, paymentOwnerResolver } from "../digivoice/billing"
import { buildCustomerProfiles, type CustomerProfile } from "../digivoice/customer-360"
import type { AppState, CustomerAdvance, CustomerAdvanceApplication, CustomerAdvanceReversal } from "../digivoice/types"
import { findCustomerForNavigation } from "./customer-navigation"
import { findInvoiceForNavigation } from "./invoice-navigation"
import { dateKeyInIst } from "./periods"
import { normalizeExactCustomerPhone } from "./resolve"
import { stripWakePhrase } from "./wake"

const referencePattern = /^[A-Z0-9][A-Z0-9-]{3,47}$/
const receiptId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const maxPaise = 99999999999
const exactName = (name: string) => name.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase()

type AdvanceInput = Pick<CustomerAdvance, "phone" | "amountPaise" | "method" | "reference">
const syntax = "Use: Record advance of ₹500.25 for customer phone 9876543210 via UPI reference ADV-001. Use UPI or card and a non-sensitive, unique receipt reference."

/** Explicit recording requests are handled locally, including malformed ones. */
export function parseCustomerAdvance(raw: string): AdvanceInput | { message: string } | null {
  const text = stripWakePhrase(raw).trim()
  const textNormalized = text.replace(/[०-९]/g, d => String(d.charCodeAt(0) - 0x966))
  if (!/^\s*(?:please\s+)?(?:record|log|add|save|register|collect|receive|apply|use|take|send|refund|transfer)\b[^\r\n]*\badvances?\b/iu.test(textNormalized)) return null
  const matched = /^(?:please\s+)?(?:record|log|save)\s+(?:(?:an?|customer)\s+)?advance\s+(?:of\s+)?₹?\s*(\d{1,9})(?:\.(\d{1,2}))?\s+for\s+customer\s+(?:phone|mobile)(?:\s+number)?\s+([+0-9 ().-]+?)\s+via\s+(upi|card)\s+reference\s+([a-z0-9-]{4,48})[.!]?$/i.exec(textNormalized)
  if (!matched) return { message: syntax }
  const phone = normalizeExactCustomerPhone(matched[3])
  const amountPaise = Number(matched[1]) * 100 + Number((matched[2] ?? "").padEnd(2, "0"))
  const reference = matched[5].toUpperCase()
  if (!phone || !amountPaise || amountPaise > maxPaise || !referencePattern.test(reference)) return { message: syntax }
  return { phone, amountPaise, method: matched[4].toLowerCase() as AdvanceInput["method"], reference }
}

function lookup(state: AppState, phone: string, profiles = buildCustomerProfiles(state.invoices, state.payments, state.orders, state.customers, liveAdvanceApplications(state))) {
  return findCustomerForNavigation(state, profiles, { kind: "phone", value: phone })
}

/** Never conflate a legacy invoice overpayment or a conflicting profile with a verified advance. */
export function availableCustomerAdvance(state: AppState, profile: CustomerProfile, profiles?: CustomerProfile[]): number | null {
  const phone = normalizeExactCustomerPhone(profile.phone ?? "")
  if (!phone) return null
  const verified = lookup(state, phone, profiles).profile
  if (!verified || verified.key !== profile.key || exactName(verified.name) !== exactName(profile.name)) return null
  const matches = (entry: { phone: string; customerName: string }) =>
    entry.phone === phone && exactName(entry.customerName) === exactName(profile.name)
  const deposits = (state.customerAdvances ?? []).reduce((sum, entry) => matches(entry) ? sum + entry.amountPaise : sum, 0)
  const applied = (liveAdvanceApplications(state) ?? []).reduce((sum, entry) => matches(entry) ? sum + entry.amountPaise : sum, 0)
  return Number.isSafeInteger(deposits) && Number.isSafeInteger(applied) && deposits >= applied ? deposits - applied : null
}

export function isCustomerAdvance(entry: unknown): entry is CustomerAdvance {
  if (!entry || typeof entry !== "object") return false
  const row = entry as CustomerAdvance
  const keys = ["id", "phone", "customerName", "amountPaise", "method", "reference", "createdAt", "receiptConfirmed"]
  const at = typeof row.createdAt === "string" ? Date.parse(row.createdAt) : NaN
  return Object.keys(row).length === keys.length && keys.every(key => Object.hasOwn(row, key)) &&
    typeof row.id === "string" && receiptId.test(row.id) &&
    typeof row.phone === "string" && /^\d{10}$/.test(row.phone) &&
    typeof row.customerName === "string" && Boolean(row.customerName.trim()) && row.customerName.length <= 300 &&
    Number.isSafeInteger(row.amountPaise) && row.amountPaise > 0 && row.amountPaise <= maxPaise &&
    (row.method === "upi" || row.method === "card") &&
    typeof row.reference === "string" && referencePattern.test(row.reference) &&
    Number.isFinite(at) && new Date(at).toISOString() === row.createdAt && row.receiptConfirmed === true
}

export function appendCustomerAdvance(state: AppState, entry: CustomerAdvance): AppState {
  if (!isCustomerAdvance(entry)) throw Error("Invalid advance receipt.")
  const match = lookup(state, entry.phone)
  if (!match.profile) throw Error(match.error)
  if (match.profile.name !== entry.customerName) throw Error("Customer details changed. Review the advance again.")
  const entries = state.customerAdvances ?? []
  if (entries.some(row => row.id === entry.id || row.reference === entry.reference) ||
      state.customerAdvanceApplications?.some(row => row.id === entry.id) ||
      state.customerAdvanceReversals?.some(row => row.id === entry.id) ||
      state.payments.some(row => row.id === entry.id || row.reference?.trim().toUpperCase() === entry.reference))
    throw Error("Payment reference already recorded.")
  const balance = availableCustomerAdvance(state, match.profile)
  if (balance === null || !Number.isSafeInteger(balance + entry.amountPaise))
    throw Error("Could not verify the recorded advance balance.")
  return { ...state, customerAdvances: [...entries, entry] }
}

export function prepareCustomerAdvance(state: AppState, input: AdvanceInput, id: string, now: number) {
  const match = lookup(state, input.phone)
  if (!match.profile) throw Error(match.error)
  const entry: CustomerAdvance = {
    ...input, id, customerName: match.profile.name, createdAt: new Date(now).toISOString(), receiptConfirmed: true,
  }
  // Validate eligibility without committing; actual append only follows the explicit checkbox.
  const candidate = appendCustomerAdvance(state, entry)
  const balance = availableCustomerAdvance(candidate, match.profile)
  if (balance === null) throw Error("Could not verify the recorded advance balance.")
  return {
    entry,
    istDay: dateKeyInIst(entry.createdAt),
    summary: `${entry.customerName} · ${entry.phone}\n${formatINR(entry.amountPaise)} via ${entry.method.toUpperCase()} · receipt ${entry.reference}\nAvailable recorded advance after save: ${formatINR(balance)}. No invoice payment or money transfer.`,
  }
}
export type CustomerAdvanceReview = ReturnType<typeof prepareCustomerAdvance>

type ApplyInput = { invoiceNumber: string; amountPaise: number }
const applySyntax = "Use: Apply advance of ₹100.25 to invoice INV-20261216-0001. Specify an amount and the full invoice number."
const invoiceNumberPattern = /^(?=.{3,56}$)(?=.*\d)[A-Z0-9]+(?:-[A-Z0-9]+)+$/

export function parseAdvanceApplication(raw: string): ApplyInput | { message: string } | null {
  const text = stripWakePhrase(raw).trim().replace(/[०-९]/g, d => String(d.charCodeAt(0) - 0x966))
  if (!/^(?:please\s+)?(?:apply|use)\b[^\r\n]*\badvances?\b/iu.test(text)) return null
  const matched = /^(?:please\s+)?(?:apply|use)\s+(?:(?:an?|customer)\s+)?advance\s+(?:of\s+)?₹?\s*(\d{1,9})(?:\.(\d{1,2}))?\s+to\s+invoice(?:\s+number)?\s+([a-z0-9-]+)[.!]?$/i.exec(text)
  if (!matched) return { message: applySyntax }
  const amountPaise = Number(matched[1]) * 100 + Number((matched[2] ?? "").padEnd(2, "0"))
  const invoiceNumber = matched[3].toUpperCase()
  if (!amountPaise || amountPaise > maxPaise || !invoiceNumberPattern.test(invoiceNumber))
    return { message: applySyntax }
  return { invoiceNumber, amountPaise }
}

export function isAdvanceApplication(value: unknown): value is CustomerAdvanceApplication {
  if (!value || typeof value !== "object") return false
  const row = value as CustomerAdvanceApplication
  const keys = ["id", "invoiceId", "phone", "customerName", "amountPaise", "createdAt"]
  const at = typeof row.createdAt === "string" ? Date.parse(row.createdAt) : NaN
  return Object.keys(row).length === keys.length && keys.every(key => Object.hasOwn(row, key)) &&
    typeof row.id === "string" && receiptId.test(row.id) &&
    typeof row.invoiceId === "string" && row.invoiceId.trim().length > 0 && row.invoiceId.length <= 200 &&
    typeof row.phone === "string" && /^\d{10}$/.test(row.phone) &&
    typeof row.customerName === "string" && Boolean(row.customerName.trim()) && row.customerName.length <= 300 &&
    Number.isSafeInteger(row.amountPaise) && row.amountPaise > 0 && row.amountPaise <= maxPaise &&
    Number.isFinite(at) && new Date(at).toISOString() === row.createdAt
}

export function advanceLegacyCustomerKeys(state: AppState) {
  const resolve = paymentOwnerResolver(state.invoices)
  const keys = new Set<string>()
  for (const payment of state.payments) {
    const { invoiceId, customer } = resolve(payment)
    if (!invoiceId) keys.add(customerKey(customer.customerName, customer.customerPhone))
  }
  return keys
}

export function appendAdvanceApplication(state: AppState, entry: CustomerAdvanceApplication): AppState {
  if (!isAdvanceApplication(entry)) throw Error("Invalid advance application.")
  const entries = state.customerAdvanceApplications ?? []
  if (entries.some(row => row.id === entry.id) || state.customerAdvances?.some(row => row.id === entry.id) ||
      state.payments.some(row => row.id === entry.id) || state.customerAdvanceReversals?.some(row => row.id === entry.id))
    throw Error("This advance application has already been recorded.")
  const invoices = state.invoices.filter(row => row.id === entry.invoiceId)
  const invoice = invoices[0]
  if (invoices.length !== 1 || !invoiceNumberPattern.test(invoice?.number.toUpperCase() ?? "") ||
      findInvoiceForNavigation(state.invoices, invoice.number).record?.id !== entry.invoiceId)
    throw Error("The exact invoice could not be verified.")
  const orders = state.orders.filter(row => row.id === invoice.orderId)
  if (orders.length !== 1 || orders[0].invoiceId !== invoice.id || orders[0].status !== "FINALIZED" ||
      normalizeExactCustomerPhone(orders[0].customerPhone ?? "") !== entry.phone ||
      exactName(orders[0].customerName) !== exactName(invoice.customerName))
    throw Error("The finalized sale could not be verified.")
  const match = lookup(state, entry.phone)
  if (!match.profile) throw Error(match.error)
  if (entry.phone !== normalizeExactCustomerPhone(invoice.customerPhone ?? "") ||
      entry.customerName !== invoice.customerName || exactName(match.profile.name) !== exactName(entry.customerName))
    throw Error("Invoice and advance customer details do not match.")
  const when = Date.parse(entry.createdAt)
  const saleTime = Date.parse(invoice.createdAt)
  if (!Number.isFinite(saleTime) || when < saleTime ||
      [...(state.customerAdvances ?? []), ...entries].some(row =>
        row.phone === entry.phone && exactName(row.customerName) === exactName(entry.customerName) && when < Date.parse(row.createdAt)))
    throw Error("The advance or invoice date changed. Review the application again.")
  const matchingIds = new Set(entries.filter(row => row.phone === entry.phone &&
    exactName(row.customerName) === exactName(entry.customerName)).map(row => row.id))
  if (state.customerAdvanceReversals?.some(row => matchingIds.has(row.applicationId) &&
      when < Date.parse(row.createdAt))) throw Error("The advance reversal date changed. Review the application again.")
  if (advanceLegacyCustomerKeys(state).has(customerKey(entry.customerName, entry.phone)))
    throw Error("This customer has older unlinked receipts. Check the ledger before using an advance.")
  const balance = availableCustomerAdvance(state, match.profile)
  const due = invoiceDues(state.invoices, state.payments, liveAdvanceApplications(state)).get(invoice.id)
  if (balance === null || due === undefined || !Number.isSafeInteger(due))
    throw Error("Could not verify the advance balance and invoice due.")
  if (entry.amountPaise > balance) throw Error("Not enough available recorded advance.")
  if (entry.amountPaise > due) throw Error("The amount is more than the invoice’s outstanding balance.")
  return { ...state, customerAdvanceApplications: [...entries, entry] }
}

export function prepareAdvanceApplication(state: AppState, input: ApplyInput, id: string, now: number) {
  const match = findInvoiceForNavigation(state.invoices, input.invoiceNumber)
  if (!match.record) throw Error(match.error)
  const invoice = match.record
  const phone = normalizeExactCustomerPhone(invoice.customerPhone ?? "")
  if (!phone) throw Error("The invoice must have an exact full customer phone number.")
  const entry: CustomerAdvanceApplication = {
    id, invoiceId: invoice.id, phone, customerName: invoice.customerName,
    amountPaise: input.amountPaise, createdAt: new Date(now).toISOString(),
  }
  const candidate = appendAdvanceApplication(state, entry)
  const profile = lookup(candidate, phone).profile!
  const balance = availableCustomerAdvance(candidate, profile)!
  const due = invoiceDues(candidate.invoices, candidate.payments, liveAdvanceApplications(candidate)).get(invoice.id)!
  return {
    entry,
    istDay: dateKeyInIst(entry.createdAt),
    summary: `Apply ${formatINR(entry.amountPaise)} from the recorded advance to ${invoice.number} · ${invoice.customerName} · ${phone}\nRemaining invoice due: ${formatINR(due)} · Available recorded advance: ${formatINR(balance)}. No new payment or money transfer. Returns on this invoice will be unavailable until advance reversal is supported.`,
  }
}
export type AdvanceApplicationReview = ReturnType<typeof prepareAdvanceApplication>

const reversalSyntax = "Use: Reverse advance application on invoice INV-20261216-0001. If there are several, add the exact application ID after the invoice number."
type ReversalInput = { invoiceNumber: string; applicationId?: string }
export function parseAdvanceReversal(raw: string): ReversalInput | { message: string } | null {
  const text = stripWakePhrase(raw).trim().replace(/\s+/gu, " ")
  if (!/^(?:please )?(?:reverse|undo|cancel)\b.*\badvance\b/i.test(text)) return null
  const matched = /^(?:please )?(?:reverse|undo|cancel) advance application on invoice ([a-z0-9-]+)(?: application ([a-f0-9-]+))?[.!]?$/i.exec(text)
  if (!matched || !invoiceNumberPattern.test(matched[1].toUpperCase()) ||
      (matched[2] && !receiptId.test(matched[2].toLowerCase()))) return { message: reversalSyntax }
  return { invoiceNumber: matched[1].toUpperCase(), applicationId: matched[2]?.toLowerCase() }
}

export function isAdvanceReversal(value: unknown): value is CustomerAdvanceReversal {
  if (!value || typeof value !== "object") return false
  const row = value as CustomerAdvanceReversal
  const at = typeof row.createdAt === "string" ? Date.parse(row.createdAt) : NaN
  return Object.keys(row).length === 3 && ["id", "applicationId", "createdAt"].every(k => Object.hasOwn(row, k)) &&
    typeof row.id === "string" && receiptId.test(row.id) &&
    typeof row.applicationId === "string" && receiptId.test(row.applicationId) &&
    Number.isFinite(at) && new Date(at).toISOString() === row.createdAt
}

export function appendAdvanceReversal(state: AppState, entry: CustomerAdvanceReversal): AppState {
  if (!isAdvanceReversal(entry)) throw Error("Invalid advance reversal.")
  const history = state.customerAdvanceReversals ?? []
  if (history.some(row => row.id === entry.id || row.applicationId === entry.applicationId) ||
      state.customerAdvanceApplications?.some(row => row.id === entry.id) ||
      state.customerAdvances?.some(row => row.id === entry.id) ||
      state.payments.some(row => row.id === entry.id)) throw Error("This advance application was already reversed or the operation ID was used.")
  const matches = (state.customerAdvanceApplications ?? []).filter(row => row.id === entry.applicationId)
  const row = matches[0]
  if (matches.length !== 1 || !isAdvanceApplication(row) || entry.createdAt < row.createdAt)
    throw Error("The recorded application or its date could not be verified.")
  const invoice = state.invoices.find(i => i.id === row.invoiceId)
  const order = state.orders.filter(o => invoice && o.id === invoice.orderId)
  const profile = lookup(state, row.phone).profile
  if (!invoice || findInvoiceForNavigation(state.invoices, invoice.number).record?.id !== invoice.id ||
      order.length !== 1 || order[0].status !== "FINALIZED" || order[0].invoiceId !== invoice.id ||
      !profile || exactName(profile.name) !== exactName(row.customerName) ||
      invoice.customerName !== row.customerName || normalizeExactCustomerPhone(invoice.customerPhone ?? "") !== row.phone ||
      normalizeExactCustomerPhone(order[0].customerPhone ?? "") !== row.phone || exactName(order[0].customerName) !== exactName(row.customerName) ||
      advanceLegacyCustomerKeys(state).has(customerKey(row.customerName, row.phone)))
    throw Error("The exact invoice or customer ledger could not be verified.")
  const before = invoiceDues(state.invoices, state.payments, liveAdvanceApplications(state)).get(invoice.id)
  const balance = availableCustomerAdvance(state, profile)
  if (before === undefined || !Number.isSafeInteger(before) || before < 0 || balance === null ||
      !Number.isSafeInteger(before + row.amountPaise) || !Number.isSafeInteger(balance + row.amountPaise))
    throw Error("The invoice due or available advance could not be verified.")
  return { ...state, customerAdvanceReversals: [...history, entry] }
}

export function prepareAdvanceReversal(state: AppState, input: ReversalInput, id: string, now: number) {
  const match = findInvoiceForNavigation(state.invoices, input.invoiceNumber)
  if (!match.record) throw Error(match.error)
  const invoice = match.record
  const rows = (liveAdvanceApplications(state) ?? []).filter(row => row.invoiceId === invoice.id)
  if (!input.applicationId && rows.length > 1) {
    const choices = rows.slice(0, 6).map(row => row.id + " (" + formatINR(row.amountPaise) + ")").join(", ")
    throw Error("More than one live advance application. Add ‘application’ and the exact ID: " + choices)
  }
  const row = input.applicationId ? rows.find(row => row.id === input.applicationId) : rows[0]
  if (!row) throw Error("No matching live advance application to reverse on this invoice.")
  const entry = { id, applicationId: row.id, createdAt: new Date(now).toISOString() }
  const candidate = appendAdvanceReversal(state, entry)
  const profile = lookup(candidate, row.phone).profile!
  const balance = availableCustomerAdvance(candidate, profile)!
  const due = invoiceDues(candidate.invoices, candidate.payments, liveAdvanceApplications(candidate)).get(invoice.id)!
  return {
    entry, istDay: dateKeyInIst(entry.createdAt),
    summary: `Reverse ${formatINR(row.amountPaise)} on ${invoice.number} · ${row.customerName}\nInvoice due after reversal: ${formatINR(due)} · Available recorded advance: ${formatINR(balance)}. No new receipt, refund, or money transfer.`,
  }
}
export type AdvanceReversalReview = ReturnType<typeof prepareAdvanceReversal>
