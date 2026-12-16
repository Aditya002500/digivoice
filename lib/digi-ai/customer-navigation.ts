import { customerKey, paymentOwnerResolver } from "../digivoice/billing"
import type { CustomerProfile } from "../digivoice/customer-360"
import type { AppState } from "../digivoice/types"
import { normalizeExactCustomerPhone } from "./resolve"
import { stripWakePhrase } from "./wake"

export type CustomerSelector = { kind: "name" | "phone"; value: string }
export type CustomerFocus = {
  token: number
  owner: string | null
  scope: string
  key: string
  selector: CustomerSelector
}

const exactName = (name: string) =>
  name.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase()

export function parseCustomerNavigation(raw: string): CustomerSelector | null {
  const text = stripWakePhrase(raw).trim().replace(/[?!.।]+$/u, "").replace(/\s+/gu, " ")
  if (/^(?:open|go to)\s+(?:the\s+)?customer\s+(?:360|directory|section|page|tab)$/i.test(text)) return null
  const match = /^(?:open|go to)\s+(?:the\s+)?customer(?:\s+(.+))?$/i.exec(text)
    ?? /^(?:customer|ग्राहक)\s+(.+?)\s+(?:kholo|खोलो|खोलें)$/iu.exec(text)
  if (!match) return null
  const target = match[1] ?? ""
  const phone = /^(?:(?:with|by)\s+)?(?:phone|mobile|फ़ोन|फोन|मोबाइल)(?:\s+number)?(?:\s+(.*))?$/iu.exec(target)
  if (phone || /^[+0-9०-९ ().-]+$/u.test(target))
    return { kind: "phone", value: phone ? phone[1] ?? "" : target }
  return { kind: "name", value: target }
}

const noMatch = { error: "Could not find a customer matching that name or phone." } as const
const conflict = { error: "More than one customer matches. Use the customer’s full phone number." } as const
const badPhone = { error: "Use the customer's full 10-digit phone number, with or without +91." } as const

export function findCustomerForNavigation(
  state: AppState,
  profiles: readonly CustomerProfile[],
  selector: CustomerSelector
): { profile: CustomerProfile; error?: never } | { error: string; profile?: never } {
  const phone = selector.kind === "phone" ? normalizeExactCustomerPhone(selector.value) : undefined
  if (selector.kind === "phone" && !phone) return badPhone
  const name = selector.kind === "name" ? exactName(selector.value) : ""
  if (selector.kind === "name" && !name) return { error: "Give the customer’s full name or phone number." } as const
  const resolvePayment = paymentOwnerResolver(state.invoices)
  const identities = [
    ...state.invoices.map(row => ({ name: row.customerName, phone: row.customerPhone })),
    ...state.orders.map(row => ({ name: row.customerName, phone: row.customerPhone })),
    ...(state.customers ?? []).map(row => ({ name: row.name, phone: row.phone })),
    ...state.payments.map(row => {
      const { customer } = resolvePayment(row)
      return { name: customer.customerName, phone: customer.customerPhone }
    }),
  ]
  const candidates = profiles.filter(row => phone
    ? normalizeExactCustomerPhone(row.phone ?? "") === phone
    : exactName(row.name) === name)
  if (candidates.length > 1) return conflict
  const profile = candidates[0]
  if (!profile) return noMatch

  // The legacy ledger keys on the last ten digits. Refuse merged identities
  // rather than exposing someone else's bills through a superficially exact match.
  const profilePhone = normalizeExactCustomerPhone(profile.phone ?? "")
  const group = identities.filter(row => customerKey(row.name, row.phone) === profile.key)
  if (group.some(row => exactName(row.name) !== exactName(profile.name) ||
    (profile.key.startsWith("phone:") &&
      (!profilePhone || normalizeExactCustomerPhone(row.phone ?? "") !== profilePhone)))) {
    return { error: "Customer records have conflicting identity details. Check the register before opening this profile." } as const
  }

  const namesakes = identities.some(row => exactName(row.name) === exactName(profile.name) &&
    customerKey(row.name, row.phone) !== profile.key &&
    Boolean(row.phone))
  // Customer 360 can attach a cart without a phone to the first same-name
  // profile. Don't display such an unverified cart in a targeted detail.
  return { profile: namesakes
    ? { ...profile, openOrders: profile.openOrders.filter(order =>
        Boolean(order.customerPhone) && customerKey(order.customerName, order.customerPhone) === profile.key) }
    : profile } as const
}

export function focusedCustomer(state: AppState, profiles: readonly CustomerProfile[], focus: CustomerFocus, scope: string, owner: string | null) {
  if (scope !== focus.scope || owner !== focus.owner) return undefined
  const result = findCustomerForNavigation(state, profiles, focus.selector)
  return result.profile?.key === focus.key ? result.profile : undefined
}
