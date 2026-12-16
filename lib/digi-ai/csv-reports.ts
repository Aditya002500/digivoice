import type { AppState } from "../digivoice/types"
import { dateKeyInIst, PERIOD_LABEL, salesForPeriod } from "./periods"
import type { Period } from "./types"

export type CsvReportRequest =
  | { report: "inventory" }
  | { report: "sales"; period: Period }

const periodByPhrase = new Map<string, Period>([
  ["today", "today"], ["aaj", "today"], ["आज", "today"],
  ["yesterday", "yesterday"], ["बीता कल", "yesterday"],
  ["this week", "week"], ["is hafte", "week"], ["इस हफ्ते", "week"],
  ["this month", "month"], ["is mahine", "month"], ["इस महीने", "month"],
  ["all time", "all"], ["all", "all"],
])

export function parseCsvReport(text: string): CsvReportRequest | { message: string } | null {
  const input = text.normalize("NFKC").trim().toLowerCase()
    .replace(/[.!?।]+$/u, "").replace(/\s+/gu, " ")
  if (!/\bcsv\b|सीएसवी/u.test(input) ||
      !/\b(?:download|export|send|email|share|get|save|create|generate|prepare|print|provide|nikalo|karo)\b|डाउनलोड|निर्यात|भेज/u.test(input)) return null

  if (/^(?:please )?(?:download|export) (?:the )?(?:inventory|stock)(?: report)?(?: (?:as|to))? csv$/u.test(input) ||
      /^(?:inventory|stock)(?: ka)? csv (?:download karo|nikalo)$/u.test(input) ||
      /^(?:इन्वेंटरी|स्टॉक) (?:की )?(?:csv|सीएसवी) डाउनलोड करो$/u.test(input)) {
    return { report: "inventory" }
  }
  const english = /^(?:please )?(?:download|export) (?:the )?sales(?: report)?(?: (?:as|to))? csv(?: for (.+))?$/u.exec(input)
  const colloquial = /^(.+?) (?:ki )?sales(?: report)? csv (?:download karo|nikalo)$/u.exec(input)
  const hindi = /^(.+) की बिक्री (?:csv|सीएसवी) डाउनलोड करो$/u.exec(input)
  const requestedPeriod = english?.[1] ?? colloquial?.[1] ?? hindi?.[1]
  const period = requestedPeriod ? periodByPhrase.get(requestedPeriod) : undefined
  if (period) return { report: "sales", period }
  if (english || colloquial || hindi) {
    return { message: "Choose a sales period: today, yesterday, this week, this month, or all time (India time)." }
  }
  return { message: "Only standalone local Inventory CSV and Sales CSV downloads are supported. Try “Download inventory CSV” or “Download sales CSV for today”." }
}

// Preserve CSV separators, embedded quotes and line endings while keeping
// text beginning with spreadsheet formula syntax inert. Number cells come
// only from validated numeric workspace fields, not transcript text.
function csvText(value: string) {
  const guarded = /^[\s\p{Cc}\p{Cf}]*[=+\-@]/u.test(value.normalize("NFKC")) ||
    /^[\s\p{Cf}]*[\t\r\n]/u.test(value) ? "'" + value : value
  return /[",\r\n]/u.test(guarded) ? '"' + guarded.replaceAll('"', '""') + '"' : guarded
}

function numeric(value: number, paise = false) {
  if (!Number.isFinite(value) || (paise && !Number.isSafeInteger(value))) {
    throw Error("A report value is invalid. Check the shop records before downloading.")
  }
  return String(value)
}

export function prepareCsvReport(state: Pick<AppState, "products" | "orders">, request: CsvReportRequest, now = Date.now()) {
  if (request.report === "inventory") {
    const rows = state.products.filter(product => product.active).map(product => [
      csvText(product.id), csvText(product.name), csvText(product.unit), numeric(product.pricePaise, true),
      numeric(product.stock), csvText(product.stockUnit),
    ].join(","))
    return {
      filename: "inventory.csv",
      description: "Inventory CSV · " + rows.length + " active products · local download only",
      body: ["product_id,name,unit,price_paise,stock,stock_unit", ...rows, ""].join("\r\n"),
    }
  }
  const orders = salesForPeriod(state.orders, request.period, now)
    .filter(order => Date.parse(order.finalizedAt!) <= now)
  let billed = 0
  for (const order of orders) {
    numeric(order.totalPaise, true)
    billed += order.totalPaise
    numeric(billed, true)
  }
  const day = dateKeyInIst(new Date(now))
  return {
    filename: "sales-" + request.period + ".csv",
    description: "Sales CSV · " + PERIOD_LABEL[request.period] + " (India time; " + day + ") · " +
      orders.length + " finalized bills · billed totals, not receipts · local download only",
    body: "period,as_of_ist_date,bill_count,billed_total_paise\r\n" +
      [request.period, day, orders.length, billed].join(",") + "\r\n",
    istDay: day,
  }
}
