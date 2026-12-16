import type { Invoice } from "../digivoice/types"
import { stripWakePhrase } from "./wake"

export type InvoiceFocus = {
  token: number
  owner: string | null
  scope: string
  id: string
  number: string
}

export function parseInvoiceNavigation(raw: string): { number: string | null } | null {
  const text = stripWakePhrase(raw).trim().replace(/[?!।.]$/u, "").replace(/\s+/g, " ")
  if (/^(?:open|go to)\s+(?:the\s+)?invoice\s+(?:register|section|page|tab)$/i.test(text)) return null
  const match = /^(?:open|go to)\s+(?:the\s+)?(?:invoice|bill)(?:\s+number\b)?(?:\s+(.*))?$/i.exec(text)
    ?? /^(?:invoice|bill|इनवॉइस|बिल)\s+(\S+)\s+(?:kholo|खोलो|खोलें)$/iu.exec(text)
  if (!match) return null
  const number = (match[1] ?? "").replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966)).toUpperCase()
  return { number: /^(?=.{3,56}$)(?=.*\d)[A-Z0-9]+(?:-[A-Z0-9]+)+$/.test(number) ? number : null }
}

export function findInvoiceForNavigation(invoices: readonly Invoice[], number: string) {
  const matches = invoices.filter((row) => row.number.toUpperCase() === number.toUpperCase())
  if (matches.length > 1) return { error: "More than one invoice matches " + number + "." } as const
  const record = matches[0]
  if (!record) return { error: "Could not find invoice " + number + " in this shop." } as const
  if (invoices.filter((row) => row.id === record.id).length !== 1)
    return { error: "Could not verify a unique record for invoice " + number + "." } as const
  return { record } as const
}

export function focusedInvoice(invoices: readonly Invoice[], focus: InvoiceFocus, scope: string, owner: string | null) {
  if (focus.scope !== scope || focus.owner !== owner) return undefined
  const match = findInvoiceForNavigation(invoices, focus.number)
  return match.record?.id === focus.id ? match.record : undefined
}
