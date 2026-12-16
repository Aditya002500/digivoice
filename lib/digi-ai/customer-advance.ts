import { formatINR } from "../digivoice/billing"
import { buildCustomerProfiles, type CustomerProfile } from "../digivoice/customer-360"
import type { AppState, CustomerAdvance } from "../digivoice/types"
import { findCustomerForNavigation } from "./customer-navigation"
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

function lookup(state: AppState, phone: string, profiles = buildCustomerProfiles(state.invoices, state.payments, state.orders, state.customers)) {
  return findCustomerForNavigation(state, profiles, { kind: "phone", value: phone })
}

/** Never conflate a legacy invoice overpayment or a conflicting profile with a verified advance. */
export function availableCustomerAdvance(state: AppState, profile: CustomerProfile, profiles?: CustomerProfile[]): number | null {
  const phone = normalizeExactCustomerPhone(profile.phone ?? "")
  if (!phone) return null
  const verified = lookup(state, phone, profiles).profile
  if (!verified || verified.key !== profile.key || exactName(verified.name) !== exactName(profile.name)) return null
  const total = (state.customerAdvances ?? []).reduce((sum, entry) =>
    entry.phone === phone && exactName(entry.customerName) === exactName(profile.name) ? sum + entry.amountPaise : sum, 0)
  return Number.isSafeInteger(total) && total >= 0 ? total : null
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
