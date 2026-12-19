import type { AppView } from "../digivoice/store"
import { localPlan } from "./voice-routing"
import { stripWakePhrase } from "./wake"

export type QueueFilter = "all" | "urgent" | "high" | "ready" | "hold"
export type InvoiceFilter = "all" | "unsent" | "sent"
export type CustomerFilter = "all" | "dues" | "repeat" | "new"
export type InsightsPeriod = "today" | "week" | "month" | "all"
export type VoiceScreenTarget =
  | { view: AppView; selection?: undefined }
  | { view: "queue"; selection: QueueFilter }
  | { view: "invoices"; selection: InvoiceFilter }
  | { view: "customers"; selection: CustomerFilter }
  | { view: "insights"; selection: InsightsPeriod }
  | { view: "catalogue"; selection: string }

const queue = [
  ["all", ["all", "all orders", "सभी"]],
  ["urgent", ["urgent", "urgent orders", "ज़रूरी"]],
  ["high", ["high", "high priority", "high priority orders"]],
  ["ready", ["ready", "ready orders", "packed", "packed orders", "तैयार"]],
  ["hold", ["hold", "on hold", "held", "held orders", "on hold orders"]],
] as const
const invoices = [
  ["all", ["all", "all invoices", "all bills", "सभी"]],
  ["unsent", ["unsent", "unsent invoices", "unsent bills", "no email record"]],
  ["sent", ["sent", "sent invoices", "sent bills", "recorded sends"]],
] as const
const customers = [
  ["all", ["all", "all customers", "सभी"]],
  ["dues", ["dues", "has dues", "customers with dues", "बकाया"]],
  ["repeat", ["repeat", "repeat customers", "repeat buyers"]],
  ["new", ["new", "one-time", "one time", "one-time buyers", "one time buyers"]],
] as const
const insights = [
  ["today", ["today", "आज"]],
  ["week", ["week", "this week", "इस हफ्ते"]],
  ["month", ["month", "this month", "इस महीने"]],
  ["all", ["all", "all time", "overall", "सभी"]],
] as const
const sections = [
  ["queue", ["order queue", "queue", "कतार", "क्यू"]],
  ["invoices", ["invoice register", "invoices", "bills", "बिल", "इनवॉइस"]],
  ["customers", ["customer 360", "customers", "ग्राहक"]],
  ["insights", ["business reports", "insights", "reports", "रिपोर्ट"]],
  ["catalogue", ["catalogue", "catalog", "inventory", "कैटलॉग", "इन्वेंटरी"]],
] as const

export const voiceLabel = (text: string) => text.normalize("NFC").toLowerCase().trim().replace(/\s+/gu, " ")
const select = <T extends string>(rows: readonly (readonly [T, readonly string[]])[], value: string) =>
  rows.find(([, aliases]) => aliases.includes(value))?.[0]

function pick(view: AppView, value: string): VoiceScreenTarget | undefined {
  switch (view) {
    case "queue": { const selection = select(queue, value); return selection ? { view, selection } : undefined }
    case "invoices": { const selection = select(invoices, value); return selection ? { view, selection } : undefined }
    case "customers": { const selection = select(customers, value); return selection ? { view, selection } : undefined }
    case "insights": { const selection = select(insights, value); return selection ? { view, selection } : undefined }
    case "catalogue": return value.length > 0 && value.length <= 80 ? { view, selection: value } : undefined
    default: return undefined
  }
}

export function parseVoiceScreen(raw: string, activeView: AppView): VoiceScreenTarget | { error: string } | undefined {
  if (raw.length > 256) return undefined
  const text = voiceLabel(stripWakePhrase(raw))
    .replace(/[.!?।]+$/u, "")
    .replace(/^(?:please|कृपया)\s+|\s+(?:please|कृपया)$/gu, "")
  const command = /^(?:switch to|change to|go to|navigate to|open|show(?: me)?|select|filter(?: by| to)?) (?:the )?(.+)$/u.exec(text)?.[1]
    ?? /^(.+?) (?:tab kholo|tab dikhao|tab par jao|kholo|dikhao|खोलो|खोलें|दिखाओ|दिखाएँ|पर जाओ)$/u.exec(text)?.[1]
  if (!command) return undefined

  const suffix = /\s+(?:tab|filter|category|टैब|फिल्टर|श्रेणी)$/u
  const body = command.replace(suffix, "").trim()
  const category = /^(?:category|श्रेणी) (.+)$/u.exec(body)?.[1] ??
    (/(?: category| श्रेणी)$/u.test(command) ? body : undefined)
  if (category && (activeView === "catalogue" || suffix.test(command))) return pick("catalogue", category)

  for (const [view, aliases] of sections) {
    for (const alias of aliases) {
      const qualified = ["tab in ", "filter in ", "tab on ", "filter on "].find(joiner => body.endsWith(" " + joiner + alias))
      const tail = qualified ? body.slice(0, -qualified.length - alias.length - 1) : body.startsWith(alias + " ") ? body.slice(alias.length + 1).replace(/^(?:to|by|for|category) /u, "")
        : body.endsWith(" " + alias) ? body.slice(0, -alias.length - 1) : undefined
      if (tail) {
        const result = pick(view, tail)
        if (result && (view !== "catalogue" || suffix.test(command) || body.startsWith(alias + " category "))) return result
      }
    }
  }

  if (/\borders$/u.test(body)) {
    const result = pick("queue", body)
    if (result) return result
  }
  if (/\b(?:invoices|bills)$/u.test(body)) {
    const result = pick("invoices", body)
    if (result) return result
  }
  if (/\b(?:customers|buyers|with dues)$/u.test(body)) {
    const result = pick("customers", body)
    if (result) return result
  }

  // Reuse the existing canonical screen names; never execute another tool here.
  const existing = localPlan(raw, activeView)
  if (existing) return existing.length === 1 && existing[0].tool === "navigate" ? { view: existing[0].view } : undefined
  if (suffix.test(command)) {
    const result = pick(activeView, body)
    return result ?? { error: "Name one of the filters shown on this screen, or name the screen and its filter." }
  }
}
