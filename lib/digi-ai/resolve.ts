import {
  liveAdvanceApplications,
  customerBalances,
  customerKey,
  findCustomerBalances,
  normalizeCustomerName,
  type CustomerBalance,
} from "@/lib/digivoice/billing"
import type { AppState, Invoice, Order, Product } from "@/lib/digivoice/types"

export const normalizeText = normalizeCustomerName

const DEVA_CONSONANTS: Record<string, string> = {
  क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "n",
  च: "ch", छ: "chh", ज: "j", झ: "jh", ञ: "n",
  ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n",
  त: "t", थ: "th", द: "d", ध: "dh", न: "n",
  प: "p", फ: "f", ब: "b", भ: "bh", म: "m",
  य: "y", र: "r", ल: "l", व: "v", श: "sh",
  ष: "sh", स: "s", ह: "h",
}
const DEVA_VOWELS: Record<string, string> = {
  अ: "a", आ: "a", इ: "i", ई: "i", उ: "u", ऊ: "u", ऋ: "ri",
  ए: "e", ऐ: "ai", ओ: "o", औ: "au",
}
const DEVA_MATRAS: Record<string, string> = {
  "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri",
  "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ं": "n", "ँ": "n", "ः": "h",
}

export function transliterateDevanagari(text: string) {
  let out = ""
  const chars = [...text]
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]
    if (ch === "्" || ch === "़") continue
    if (DEVA_VOWELS[ch]) {
      out += DEVA_VOWELS[ch]
      continue
    }
    if (DEVA_MATRAS[ch]) {
      out += DEVA_MATRAS[ch]
      continue
    }
    const cons = DEVA_CONSONANTS[ch]
    if (cons) {
      out += cons
      const next = chars[i + 1]
      if (
        next &&
        next !== "्" &&
        !DEVA_MATRAS[next] &&
        (DEVA_CONSONANTS[next] || DEVA_VOWELS[next])
      ) {
        out += "a"
      }
      continue
    }
    out += ch
  }
  return out
}

export function phoneticKey(text: string) {
  return transliterateDevanagari(text)
    .toLowerCase()
    .replace(/qu/g, "kv")
    .replace(/ph/g, "f")
    .replace(/w/g, "v")
    .replace(/ee|ea/g, "i")
    .replace(/oo/g, "u")
    .replace(/aa/g, "a")
    .replace(/[ae]+/g, "a")
    .replace(/y/g, "i")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

export function sameNameOrPhonetic(a: string, b: string) {
  const cleanA = a.trim().toLowerCase()
  const cleanB = b.trim().toLowerCase()
  if (cleanA === cleanB) return true
  const keyA = phoneticKey(a)
  const keyB = phoneticKey(b)
  return Boolean(keyA && keyB && keyA === keyB)
}

export type Resolution<T> =
  | { ok: true; value: T }
  | {
      ok: false
      code: "not_found" | "ambiguous"
      message: string
      candidates?: string[]
    }

export function orderLabel(order: Order) {
  return `${order.code} for ${order.customerName}`
}

export function productMatches(product: Product, query: string) {
  const q = normalizeText(query)
  if (!q) return false
  return (
    normalizeText(product.name) === q ||
    normalizeText(product.id) === q ||
    product.aliases.some((alias) => normalizeText(alias) === q)
  )
}

export function searchProducts(products: Product[], query?: string) {
  const q = normalizeText(query ?? "")
  if (!q) return products
  const exact = products.filter((product) => productMatches(product, q))
  if (exact.length) return exact
  return products.filter(
    (product) =>
      normalizeText(product.name).includes(q) ||
      normalizeText(product.id).includes(q) ||
      product.aliases.some((alias) => normalizeText(alias).includes(q)) ||
      normalizeText(product.category).includes(q)
  )
}

export function resolveProduct(
  state: AppState,
  query: string
): Resolution<Product> {
  const q = normalizeText(query)
  if (!q) {
    return {
      ok: false,
      code: "not_found",
      message: "Which product should I update?",
    }
  }
  const exact = state.products.filter((product) => productMatches(product, q))
  const matches = exact.length ? exact : searchProducts(state.products, q)
  if (matches.length === 1) return { ok: true, value: matches[0] }
  if (matches.length === 0) {
    return {
      ok: false,
      code: "not_found",
      message: `I couldn't find “${query}” in the catalogue.`,
    }
  }
  return {
    ok: false,
    code: "ambiguous",
    message: `“${query}” matches more than one product. Which one do you mean?`,
    candidates: matches.slice(0, 6).map((product) => product.name),
  }
}

export function resolveOrder(
  state: AppState,
  query?: string
): Resolution<Order> {
  const q = normalizeText(query ?? "")
  if (!q) {
    const active = state.orders.find((order) => order.id === state.activeOrderId)
    if (active) return { ok: true, value: active }
    return {
      ok: false,
      code: "not_found",
      message: "There is no active cart. Which order do you mean?",
    }
  }
  const exact = state.orders.filter(
    (order) =>
      order.id === query ||
      normalizeText(order.code) === q ||
      normalizeText(order.customerName) === q
  )
  const matches = exact.length
    ? exact
    : state.orders.filter(
        (order) =>
          normalizeText(order.code).includes(q) ||
          normalizeText(order.customerName).includes(q) ||
          normalizeText(order.id).includes(q)
      )
  if (matches.length === 1) return { ok: true, value: matches[0] }
  if (matches.length === 0) {
    return {
      ok: false,
      code: "not_found",
      message: `I couldn't find an order for “${query}”.`,
    }
  }
  return {
    ok: false,
    code: "ambiguous",
    message: `“${query}” matches more than one order. Which one do you mean?`,
    candidates: matches.slice(0, 6).map(orderLabel),
  }
}

export interface CustomerMatch extends CustomerBalance {
  email?: string
  lastInvoiceNumber?: string
}

function contactMap(state: AppState) {
  const emails = new Map<string, string>()
  const lastInvoice = new Map<string, Invoice>()
  const details = new Map<string, { name: string; phone?: string }>()
  for (const invoice of [...state.invoices].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  )) {
    const key = customerKey(invoice.customerName, invoice.customerPhone)
    if (invoice.customerEmail && !emails.has(key)) emails.set(key, invoice.customerEmail)
    if (!lastInvoice.has(key)) lastInvoice.set(key, invoice)
    if (!details.has(key)) {
      details.set(key, { name: invoice.customerName, phone: invoice.customerPhone })
    }
  }
  for (const order of [...state.orders].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  )) {
    const key = customerKey(order.customerName, order.customerPhone)
    if (order.customerEmail && !emails.has(key)) emails.set(key, order.customerEmail)
    if (!details.has(key)) {
      details.set(key, { name: order.customerName, phone: order.customerPhone })
    }
  }
  return { emails, lastInvoice, details }
}

export function allCustomers(state: AppState): CustomerMatch[] {
  const contacts = contactMap(state)
  return customerBalances(state.invoices, state.payments, liveAdvanceApplications(state)).map((balance) => ({
    ...balance,
    email: contacts.emails.get(balance.key),
    lastInvoiceNumber: contacts.lastInvoice.get(balance.key)?.number,
  }))
}

export function searchCustomers(state: AppState, query: string): CustomerMatch[] {
  return findCustomerBalances(allCustomers(state), query).sort(
    (a, b) => b.outstandingPaise - a.outstandingPaise
  )
}

// Payment targets use the complete Indian phone number, not the suffixes
// intentionally accepted by read-only customer search.
export function normalizeExactCustomerPhone(value: string): string | undefined {
  const input = value.trim().replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966))
  if (!/^\+?[0-9 ().-]+$/.test(input)) return undefined
  const digits = input.replace(/\D/g, "")
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2)
  if (!input.startsWith("+") && digits.length === 10) return digits
  return undefined
}

function matchesCustomerName(customer: CustomerMatch, query: string) {
  const normalized = normalizeCustomerName(query)
  return Boolean(normalized && ` ${normalizeCustomerName(customer.name)} `.includes(` ${normalized} `))
}

export function resolveCustomer(
  state: AppState,
  query: string,
  phone?: string
): Resolution<CustomerMatch> {
  const nameOrPhone = query.trim()
  const queryIsPhone = /^[+0-9०-९ ().-]+$/.test(nameOrPhone) && /[0-9०-९]/.test(nameOrPhone)
  const requestedPhone = phone ?? (queryIsPhone ? nameOrPhone : undefined)
  const customers = allCustomers(state)
  let matches: CustomerMatch[]
  if (requestedPhone !== undefined) {
    const completePhone = normalizeExactCustomerPhone(requestedPhone)
    if (!completePhone) {
      return {
        ok: false,
        code: "not_found",
        message: "Use the customer's full 10-digit phone number, with or without +91.",
      }
    }
    matches = customers.filter((customer) =>
      normalizeExactCustomerPhone(customer.phone ?? "") === completePhone &&
      (!nameOrPhone ||
        (queryIsPhone
          ? normalizeExactCustomerPhone(nameOrPhone) === completePhone
          : matchesCustomerName(customer, nameOrPhone)))
    )
    if (!matches.length) {
      return {
        ok: false,
        code: "not_found",
        message: "No billed customer matches the supplied phone and customer details.",
      }
    }
    // Older ledger rows use the last ten digits as their account key.
    // Refuse a write if that key also includes a differently formatted identity
    // that the exact phone selector could not safely select.
    if (state.invoices.some((invoice) =>
      customerKey(invoice.customerName, invoice.customerPhone) === `phone:${completePhone}` &&
      normalizeExactCustomerPhone(invoice.customerPhone ?? "") !== completePhone
    )) {
      return {
        ok: false,
        code: "ambiguous",
        message: "Existing bills have conflicting phone details. Check the customer in Billing before recording this payment.",
      }
    }
  } else {
    matches = customers.filter((customer) => matchesCustomerName(customer, nameOrPhone))
  }
  if (matches.length === 1) return { ok: true, value: matches[0] }
  if (matches.length === 0) {
    return {
      ok: false,
      code: "not_found",
      message: `I couldn't find a bill for “${query}”.`,
    }
  }
  return {
    ok: false,
    code: "ambiguous",
    message: `“${query}” matches more than one customer. Which one do you mean?`,
    candidates: matches.slice(0, 6).map(
      (customer) =>
        `${customer.name}${customer.phone ? ` (${customer.phone})` : ""}`
    ),
  }
}
