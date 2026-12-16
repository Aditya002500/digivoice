import {
  liveAdvanceApplications,
  customerKey,
  formatINR,
  invoiceDues,
  invoiceAdvanceTotals,
  netInvoice,
} from "../digivoice/billing"
import type { AppState, Invoice } from "../digivoice/types"
import type { Localized } from "./butler-responses"
import { stripWakePhrase } from "./wake"

type InvoiceStatusReply = {
  text: Localized
  invoiceId?: string
  customerKey?: string
}

const identifyingCode = /^(?=.{3,56}$)(?=.*[0-9])[a-z0-9]+(?:-[a-z0-9]+)+$/i
const standalone = [
  /^(?:what is (?:the )?)?(?:payment )?status (?:of|for) (?:the )?(?:invoice|bill)(?: number)?(?: (\S+))?$/iu,
  /^(?:show|find|look up) (?:the )?(?:invoice|bill)(?: status| details| number)?(?: (\S+))?$/iu,
  /^(?:invoice|bill) (?:status|details|number)(?: (?:of )?(\S+))?(?: (?:dikhao|batao))?$/iu,
  /^(?:invoice|bill) (\S+) (?:payment status|status|details)$/iu,
  /^(?:is|was) (?:the )?(?:invoice|bill) (\S+) (?:fully )?paid$/iu,
  /^(?:how much is (?:due|outstanding) on|what is the (?:balance|amount due) on) (?:invoice|bill) (\S+)$/iu,
  /^(?:बिल|इनवॉइस) (\S+) (?:की स्थिति|का बकाया|का भुगतान)(?: (?:बताओ|बताइए|दिखाओ))?$/u,
  /^(?:बिल|इनवॉइस) (?:की स्थिति|का बकाया)(?: (?:बताओ|बताइए|दिखाओ))?$/u,
]
const multipleTargets = /^(?:(?:show|find|look up) (?:the )?(?:invoices?|bills?)|(?:status of|invoice status) (?:the )?(?:invoice )?) (\S+?)(?:,\s*| +(?:and|or|aur) +)(\S+)$/iu
const codeFirst = /^(\S+) (?:(?:payment )?status|details|ka status|ki details|ka payment status|kitna baaki|की स्थिति|का बकाया)(?: (?:dikhao|batao|बताओ|बताइए))?$/iu
const genericStatus = /^(?:what is (?:the )?)?(?:payment )?status (?:of|for) (\S+)$/iu

function normalizeInvoiceNumber(text: string) {
  return text.normalize("NFC").replace(/[०-९]/g, (digit) =>
    String(digit.charCodeAt(0) - 0x966)
  ).toUpperCase()
}

function collectTarget(raw: string, state: AppState): string | undefined {
  if (raw.length > 256) return undefined
  const text = stripWakePhrase(raw)
    .replace(/[?.!।]+$/u, "")
    .replace(/^please\s+|\s+please$/gi, "")
    .replace(/\s+/gu, " ")
    .trim()

  for (const expression of standalone) {
    const match = expression.exec(text)
    if (match) {
      const target = match[1] ?? ""
      // "Show invoice register" and "Show invoice PDF" are not status reads.
      if (/^(?:register|section|list|page|screen|tab|pdf|file|copy)$/i.test(target)) return undefined
      return /^(?:dikhao|batao)$/i.test(target) ? "" : target
    }
  }
  const multiple = multipleTargets.exec(text)
  if (multiple && multiple.slice(1).every((number) => identifyingCode.test(normalizeInvoiceNumber(number)))) return ""
  const match = codeFirst.exec(text) ?? genericStatus.exec(text)
  if (!match) return undefined
  const canonical = normalizeInvoiceNumber(match[1])
  // Preserve ordinary order lookups; the generic syntax only claims invoice
  // references known from a record or in the canonical invoice number form.
  return /^INV-/i.test(canonical) ||
    (!/^ORD-/.test(canonical) && /^[A-Z0-9]{1,8}-[0-9]{8}-[0-9]{4,}$/.test(canonical)) ||
    state.invoices.some((invoice) => invoice.number.toUpperCase() === canonical)
    ? match[1]
    : undefined
}

function readInvoiceStatusByNumber(target: string, state: AppState): InvoiceStatusReply {
  const number = normalizeInvoiceNumber(target)
  if (!identifyingCode.test(number)) {
    return { text: [
      "Give one full invoice number from Billing. I won't look up a partial number.",
      "Billing se poora invoice number batayein. Adhoore number se invoice nahi chununga.",
      "बिलिंग से पूरा बिल नंबर बताइए। अधूरे नंबर से बिल नहीं चुनूँगा।",
    ] }
  }
  const matches = state.invoices.filter((invoice) => invoice.number.toUpperCase() === number)
  if (!matches.length) {
    return { text: [
      `I couldn't find invoice ${number} in this shop's records.`,
      `Invoice ${number} is dukaan ke records mein nahi mila.`,
      `बिल ${number} इस दुकान के रिकॉर्ड में नहीं मिला।`,
    ] }
  }
  const invoice = matches[0]
  if (matches.length !== 1 || state.invoices.some((other) => other !== invoice && other.id === invoice.id)) {
    return { text: [
      `Invoice number ${number} isn't unique. Check the record in Billing before using it.`,
      `Invoice number ${number} ek se zyada records se milta hai. Billing mein record check kijiye.`,
      `बिल नंबर ${number} एक से ज़्यादा रिकॉर्ड से मिलता है। बिलिंग में रिकॉर्ड जाँचिए।`,
    ] }
  }

  const unavailable: InvoiceStatusReply = { text: [
    `I found invoice ${number}, but couldn't verify its ledger amounts. Check Billing.`,
    `Invoice ${number} mila, lekin ledger ki amounts verify nahi hui. Billing mein check kijiye.`,
    `बिल ${number} मिला, लेकिन बही की रकम की पुष्टि नहीं हुई। बिलिंग में जाँचिए।`,
  ] }
  let net: Invoice
  let balance: number | undefined
  try {
    net = netInvoice(invoice)
    balance = invoiceDues(state.invoices, state.payments, liveAdvanceApplications(state)).get(invoice.id)
  } catch {
    return unavailable
  }
  const applied = invoiceAdvanceTotals(liveAdvanceApplications(state)).get(invoice.id) ?? 0
  const received = balance === undefined ? NaN : net.totalPaise - balance - applied
  const credit = invoice.totalPaise - net.totalPaise
  if (
    balance === undefined ||
    !Number.isSafeInteger(balance) ||
    [invoice.totalPaise, invoice.taxPaise, net.totalPaise, credit, received].some(
      (amount) => !Number.isSafeInteger(amount) || amount < 0
    )
  ) {
    return unavailable
  }

  const returned = Boolean(invoice.credits?.length && !net.items.length)
  const status: Localized = returned
    ? ["returned in full", "poora return hua", "पूरा वापस किया गया"]
    : balance <= 0
      ? ["settled", "poora hisaab ho gaya", "हिसाब पूरा हुआ"]
      : received + applied > 0
        ? ["partially paid", "kuch payment hui", "आंशिक भुगतान हुआ"]
        : ["unpaid", "abhi payment nahi hui", "भुगतान बाकी है"]
  const money = formatINR
  const due = money(Math.max(balance, 0))
  return {
    text: [
      `Invoice ${invoice.number} for ${invoice.customerName}: ${status[0]}. Issued total ${money(invoice.totalPaise)} including ${money(invoice.taxPaise)} tax; credits ${money(credit)}, net billed ${money(net.totalPaise)}, payments recorded ${money(received)}${applied ? ", advance applied " + money(applied) : ""}, outstanding ${due}.`,
      `${invoice.customerName} ka invoice ${invoice.number}: ${status[1]}. Jaari total ${money(invoice.totalPaise)} (${money(invoice.taxPaise)} tax samet), credit ${money(credit)}, net bill ${money(net.totalPaise)}, darj payment ${money(received)}${applied ? ", advance lagaya " + money(applied) : ""}, baaki ${due}.`,
      `${invoice.customerName} का बिल ${invoice.number}: ${status[2]}। जारी कुल ${money(invoice.totalPaise)} (${money(invoice.taxPaise)} कर सहित), क्रेडिट ${money(credit)}, शुद्ध बिल ${money(net.totalPaise)}, दर्ज भुगतान ${money(received)}${applied ? ", अग्रिम समायोजन " + money(applied) : ""}, बकाया ${due}।`,
    ],
    invoiceId: invoice.id,
    customerKey: customerKey(invoice.customerName, invoice.customerPhone),
  }
}

/** No active cart, latest invoice, stored context, network, or model fallback. */
export function readStandaloneInvoiceStatus(transcript: string, state: AppState): InvoiceStatusReply | undefined {
  const target = collectTarget(transcript, state)
  return target === undefined ? undefined : readInvoiceStatusByNumber(target, state)
}
