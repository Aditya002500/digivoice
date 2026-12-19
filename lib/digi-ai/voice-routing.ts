import {
  operation,
  VOICE_PANEL_MODES,
  VOICE_VIEWS,
  type Operation,
} from "./voice-tools"
import type { ParsedCommand } from "../digivoice/types"
import { recognizeButler } from "./butler-knowledge"
import { stripWakePhrase } from "./wake"
import { namedCartAdd } from "./named-cart-add"

const VIEWS: Record<(typeof VOICE_VIEWS)[number], string[]> = {
  dashboard: ["dashboard", "home", "overview", "डैशबोर्ड", "होम"],
  counter: [
    "counter",
    "checkout counter",
    "billing counter",
    "billing desk",
    "काउंटर",
    "बिलिंग काउंटर",
  ],
  queue: [
    "queue",
    "order queue",
    "active orders",
    "order list",
    "ऑर्डर कतार",
    "ऑर्डर क्यू",
    "कतार",
  ],
  catalogue: [
    "catalogue",
    "catalog",
    "inventory",
    "product catalogue",
    "product catalog",
    "product list",
    "stock list",
    "इन्वेंटरी",
    "कैटलॉग",
    "कैटलॉग सूची",
    "माल की सूची",
  ],
  customers: [
    "customers",
    "customer history",
    "customer 360",
    "customer directory",
    "ग्राहक",
    "ग्राहक इतिहास",
    "कस्टमर हिस्ट्री",
  ],
  invoices: [
    "invoices",
    "invoice section",
    "invoice register",
    "bills",
    "बिल",
    "इनवॉइस",
    "बिल की सूची",
  ],
  insights: [
    "insights",
    "reports",
    "business reports",
    "analytics",
    "रिपोर्ट",
    "इनसाइट्स",
    "बिजनेस रिपोर्ट",
  ],
  settings: [
    "settings",
    "shop settings",
    "preferences",
    "shop setup",
    "सेटिंग्स",
    "दुकान की सेटिंग्स",
  ],
}
const MODES: Record<(typeof VOICE_PANEL_MODES)[number], string[]> = {
  assistant: [
    "assistant",
    "voice assistant",
    "chat assistant",
    "असिस्टेंट",
    "सहायक",
  ],
  commands: ["commands", "command mode", "voice commands", "कमांड", "कमांड्स"],
}
const routeLabel = (text: string) =>
  text
    .toLowerCase()
    .replace(/^(?:the\s+|my\s+)/, "")
    .replace(/\s+(?:screen|page|tab|section)$/, "")
    .trim()
const findAlias = <T extends string>(
  aliases: Record<T, string[]>,
  target: string
) => (Object.keys(aliases) as T[]).find((key) => aliases[key].includes(target))

const FIELD_ALIASES: Record<string, string> = {
  "my name": "ownerName",
  "owner name": "ownerName",
  "owner's name": "ownerName",
  "my full name": "ownerName",
  "mera naam": "ownerName",
  "owner ka naam": "ownerName",
  "मेरा नाम": "ownerName",
  "my shop": "name",
  "my store": "name",
  "shop name": "name",
  "store name": "name",
  "shop ka naam": "name",
  "store ka naam": "name",
  "dukaan ka naam": "name",
  "dukan ka naam": "name",
  "दुकान का नाम": "name",
  "shop address": "address",
  "store address": "address",
  "shop ka pata": "address",
  "dukaan ka pata": "address",
  "दुकान का पता": "address",
  "shop phone number": "phone",
  "store phone number": "phone",
  "shop phone": "phone",
  "store phone": "phone",
  "shop contact number": "phone",
  "dukaan ka phone": "phone",
  "दुकान का फोन": "phone",
  "shop email address": "email",
  "shop email": "email",
  "store email": "email",
  "shop ka email": "email",
  "दुकान का ईमेल": "email",
  gstin: "gstin",
  "gst number": "gstin",
  जीएसटीआईएन: "gstin",
  "upi id": "upiId",
  "upi address": "upiId",
  "यूपीआई आईडी": "upiId",
  "invoice prefix": "invoicePrefix",
  "bill prefix": "invoicePrefix",
  "बिल प्रीफिक्स": "invoicePrefix",
  "gst percentage": "taxPercent",
  "tax percentage": "taxPercent",
  "gst percent": "taxPercent",
  "tax percent": "taxPercent",
  "gst rate": "taxPercent",
  "tax rate": "taxPercent",
  gst: "taxPercent",
  "जीएसटी दर": "taxPercent",
  "maximum active cart limit": "maxActiveCarts",
  "max active cart limit": "maxActiveCarts",
  "active cart limit": "maxActiveCarts",
  "maximum active carts": "maxActiveCarts",
  "max active carts": "maxActiveCarts",
  "cart limit": "maxActiveCarts",
  "कार्ट लिमिट": "maxActiveCarts",
}
const SETTINGS_ONLY: Record<string, string> = {
  address: "address",
  phone: "phone",
  "phone number": "phone",
  "contact number": "phone",
  email: "email",
  "email address": "email",
}
const FIELD_LABELS: Record<string, string> = {
  ownerName: "owner name",
  name: "shop name",
  address: "shop address",
  phone: "shop phone number",
  email: "shop email address",
  gstin: "GSTIN",
  upiId: "UPI ID",
  invoicePrefix: "invoice prefix",
  taxPercent: "tax or GST percentage (0 to 100)",
  maxActiveCarts: "active cart limit (1 to 50)",
}
const inputHints: Record<string, string> = {
  phone: "Give a shop phone number with 7 to 15 digits.",
  email: "Give a valid shop email address.",
  gstin: "Give the 15-character GSTIN.",
  upiId: "Give the full UPI ID, such as name@bank.",
  invoicePrefix: "Use one to eight letters or digits for the invoice prefix.",
  taxPercent: "Give a tax or GST percentage from 0 to 100.",
  maxActiveCarts: "Give a whole cart limit from 1 to 50.",
}
const spokenNumbers: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  fifteen: 15,
  eighteen: 18,
  twenty: 20,
  "twenty five": 25,
  fifty: 50,
  hundred: 100,
  ek: 1,
  do: 2,
  teen: 3,
  chaar: 4,
  paanch: 5,
  das: 10,
  atharah: 18,
  एक: 1,
  दो: 2,
  तीन: 3,
  चार: 4,
  पाँच: 5,
  पांच: 5,
  दस: 10,
  अठारह: 18,
}
const latinDigits = (value: string) =>
  value.replace(/[०-९]/g, (digit) => String("०१२३४५६७८९".indexOf(digit)))
const clarification = (question: string): Operation[] => [
  { tool: "clarify", question },
]

function shopSetting(text: string, activeView?: string): Operation[] | null {
  const verb = /^(?:set|change|update|rename)\s+(?:(?:the|our)\s+)?/i.exec(text)
  const suffix = /\s+(?:rakho|karo|kar do|रखो|करो|कर दो|कर दें)$/i.exec(text)
  if (!verb && !suffix) return null
  const body = (
    verb ? text.slice(verb[0].length) : text.slice(0, suffix!.index)
  ).trim()
  const fields = {
    ...FIELD_ALIASES,
    ...(activeView === "settings" ? SETTINGS_ONLY : {}),
  }
  const folded = body.toLowerCase()
  const phrase = Object.keys(fields)
    .sort((a, b) => b.length - a.length)
    .find((key) => folded === key || folded.startsWith(key + " "))
  if (!phrase) {
    if (
      verb &&
      /^(?:(?:my )?(?:name|phone(?: number)?|address|email(?: address)?))(?:\s|$)/i.test(
        body
      )
    )
      return clarification(
        "Which record should change: your owner name, the shop contact details, or a named customer, product, or cart?"
      )
    return null
  }
  const field = fields[phrase]
  let value: unknown = body
    .slice(phrase.length)
    .trim()
    .replace(/^(?:to|as|ko|को)\s+/i, "")
    .trim()
  if (!value || /^(?:to|as|ko|को)$/i.test(value as string))
    return clarification("What should the " + FIELD_LABELS[field] + " be?")
  if (field === "taxPercent" || field === "maxActiveCarts") {
    const numeric = latinDigits(value as string)
      .toLowerCase()
      .replace(/\s*(?:%|percent(?:age)?|pratishat|प्रतिशत|carts?)$/i, "")
      .trim()
    value = /^\d+(?:\.\d+)?$/.test(numeric)
      ? Number(numeric)
      : Object.prototype.hasOwnProperty.call(spokenNumbers, numeric)
        ? spokenNumbers[numeric]
        : undefined
    if (value === undefined) return clarification(inputHints[field])
  }
  if (field === "invoicePrefix" || field === "gstin")
    value = (value as string).toUpperCase()
  const parsed = operation.safeParse({ tool: "shop_settings", [field]: value })
  return parsed.success
    ? [parsed.data]
    : clarification(
        inputHints[field] ?? "Give a valid " + FIELD_LABELS[field] + "."
      )
}

function invoiceDocument(text: string): Operation[] | null {
  const id = "([a-z0-9]+(?:-[a-z0-9]+)+)"
  const directPdf = new RegExp(
    "^(?:download|save)\\s+(?:the\\s+)?(?:pdf\\s+(?:for|of)\\s+)?(?:invoice|bill)\\s+" + id + "(?:\\s+(?:as\\s+)?pdf)?$",
    "i"
  ).exec(text)
  const spokenPdf = new RegExp(
    "^(?:invoice|bill|इनवॉइस|बिल)\\s+" + id + "\\s+(?:(?:ki|का)\\s+)?(?:pdf|पीडीएफ|पीडीएफ़)\\s+(?:download\\s+(?:karo|kar do)|डाउनलोड\\s+(?:करो|कर दो|करें))$",
    "i"
  ).exec(text)
  const draft = new RegExp(
    "^(?:prepare|open)\\s+(?:a\\s+|the\\s+)?(?:gmail\\s+|email\\s+)?draft\\s+(?:for|of)\\s+(?:invoice|bill)\\s+" + id + "$",
    "i"
  ).exec(text)
  const number = directPdf?.[1] ?? spokenPdf?.[1] ?? draft?.[1]
  if (number) {
    const file = operation.safeParse({
      tool: "invoice_file",
      invoice: number,
      mode: draft ? "email" : "pdf",
    })
    return file.success
      ? [file.data]
      : clarification("Give the exact invoice number as shown on the bill.")
  }
  if (/^(?:download|save)\s+(?:the\s+)?(?:(?:pdf\s+(?:for|of)\s+)?(?:invoice|bill)(?:\s+(?:pdf|as pdf|current|latest|last))?|(?:my |the )?(?:latest|last|current)\s+(?:invoice|bill))$/i.test(text))
    return clarification("Give the exact invoice number to download, such as INV-00001.")
  return null
}

export function localPlan(
  raw: string,
  activeView?: string,
  resolvedTheme?: string
): Operation[] | null {
  const text = stripWakePhrase(raw)
    .replace(/[.!?।]+$/, "")
    .replace(/^(?:please|कृपया)\s+/i, "")
    .replace(/\s+(?:please|कृपया)$/i, "")
    .replace(/[ \t]+/g, " ")
    .trim()
  // Resolve these well-defined multi-step flows without needing provider
  // access. Codes are preserved verbatim; record existence is checked only
  // against the current shop by preparePlan.
  const checkout = /^(?:check\s*out|checkout)\s+(?:order|cart)\s+([a-z0-9]+(?:-[a-z0-9]+)+)(?:\s+and\s+download\s+(?:the\s+)?(?:invoice|bill|pdf))?$/i.exec(text)
  if (checkout) {
    const steps: Operation[] = [{ tool: "checkout", order: checkout[1], payments: [] }]
    if (/\s+and\s+download\s/i.test(text))
      steps.push({ tool: "invoice_file", invoice: "current", mode: "pdf" })
    return steps
  }
  const byInvoice = /^(?:record|collect)\s+([0-9]+(?:\.[0-9]{1,2})?)\s*(?:rupees?\s+)?(?:(?:through|using|via)\s+)?(cash|upi|card|other)\s+(?:on|for|against)\s+(?:invoice|bill)\s+([a-z0-9]+(?:-[a-z0-9]+)+)$/i.exec(text.replace(/₹\s*/g, ""))
  if (byInvoice) {
    const parsed = operation.safeParse({
      tool: "payment", invoice: byInvoice[3], amount: Number(byInvoice[1]), method: byInvoice[2].toLowerCase(),
    })
    return parsed.success ? [parsed.data] : clarification("Specify a positive payment amount with up to two decimal places.")
  }
  const named = namedCartAdd(text)
  if (named) return named
  if (compoundRequest(text)) return null
  const document = invoiceDocument(latinDigits(text))
  if (document) return document

  if (
    /^(?:go back|back|show the previous screen|previous screen|pichle screen par jao|peeche jao|वापस जाओ|पीछे जाओ|पिछली स्क्रीन दिखाओ)$/i.test(
      text
    )
  )
    return [{ tool: "navigate_back" }]
  const navBefore =
    /^(?:go to|navigate to|take me to|open|show(?: me)?|switch to|kholo|dikhao)\s+(.+)$/i.exec(
      text
    )
  const navAfter =
    /^(.+?)\s+(?:(?:par|pe)\s+jao|kholo|dikhao|खोलो|खोलें|दिखाओ|दिखाएँ|पर जाओ|पर ले चलो)$/i.exec(
      text
    )
  const target = navBefore?.[1] ?? navAfter?.[1]
  if (target) {
    const alias = routeLabel(target)
    const panel = findAlias(MODES, alias)
    if (panel) return [{ tool: "open_voice_panel", mode: panel }]
    const view = findAlias(VIEWS, alias)
    if (view) return [{ tool: "navigate", view }]
  }

  if (/^(?:(?:toggle|flip) (?:the )?(?:theme|appearance|(?:dark|light) mode)|theme (?:badlo|badal do)|(?:थीम|रंग) (?:बदलो|बदल दो))$/iu.test(text)) {
    if (resolvedTheme !== "dark" && resolvedTheme !== "light")
      return clarification("The current appearance is not ready. Say use dark or use light theme.")
    return [{ tool: "set_theme", theme: resolvedTheme === "dark" ? "light" : "dark" }]
  }
  const themeText = text
    .toLowerCase()
    .replace(
      /^(?:set|switch|change|turn on|use|enable|follow)(?: the)?(?: (?:theme|appearance))?(?: to)?\s+/,
      ""
    )
    .replace(
      /(?:\s+(?:on|kar do|karo|kar|चालू करो|कर दो|करो|अपनाओ|follow karo))+$/,
      ""
    )
    .replace(/^(?:theme|appearance|थीम)\s+/, "")
    .replace(/\s+(?:mode|theme|appearance|setting|मोड|थीम)$/, "")
  const themes: Record<string, "dark" | "light" | "system"> = {
    dark: "dark",
    light: "light",
    system: "system",
    "device default": "system",
    "system default": "system",
    डार्क: "dark",
    लाइट: "light",
    सिस्टम: "system",
  }
  if (Object.prototype.hasOwnProperty.call(themes, themeText))
    return [{ tool: "set_theme", theme: themes[themeText] }]

  if (
    /^(?:(?:enable|turn on|unmute) (?:spoken (?:replies|responses)|voice (?:replies|responses)|(?:the )?assistant)|(?:voice replies|spoken replies) (?:on|chalu)(?: karo)?|(?:वॉइस|बोले हुए) जवाब चालू करो)$/i.test(
      text
    )
  )
    return [{ tool: "voice_preferences", spoken: true }]
  if (
    /^(?:(?:disable|turn off|mute) (?:spoken (?:replies|responses)|voice (?:replies|responses)|(?:the )?assistant)|(?:voice replies|spoken replies) (?:off|band)(?: karo)?|(?:वॉइस|बोले हुए) जवाब बंद करो)$/i.test(
      text
    )
  )
    return [{ tool: "voice_preferences", spoken: false }]
  const language =
    /^(?:(?:set|switch|change|use)(?: the)? (?:assistant language|voice language|speech language)(?: to)? (english|hindi|hinglish|auto|automatic)|(?:speak|reply|respond)(?: to me)? in (english|hindi|hinglish)|(?:assistant|voice) (?:ki )?(?:language|bhasha) (english|hindi|hinglish|auto) (?:karo|rakho)|(?:असिस्टेंट की भाषा|आवाज़ की भाषा) (हिंदी|हिन्दी|अंग्रेज़ी|अंग्रेजी|हिंग्लिश) (?:करो|रखो))$/i.exec(
      text
    )
  if (language) {
    const tag = (
      language[1] ??
      language[2] ??
      language[3] ??
      language[4]
    ).toLowerCase()
    return [
      {
        tool: "voice_preferences",
        language: /^(hindi|हिंदी|हिन्दी)$/.test(tag)
          ? "hi"
          : /^(english|अंग्रेज़ी|अंग्रेजी)$/.test(tag)
            ? "en"
            : "auto",
      },
    ]
  }
  if (
    /^(?:set|switch|change)(?: the)? (?:assistant language|voice language|speech language)(?: to)?$/i.test(
      text
    )
  )
    return clarification(
      "Choose English, Hindi, or automatic language for spoken replies."
    )

  return shopSetting(text, activeView)
}

export function compoundRequest(text: string) {
  return /\b(?:and|then|aur|phir)\s+(?:then\s+)?(?:add|apply|set|change|give|generate|record|charge|open|create|switch|bill|collect|send|mark|remove|checkout|take|pay|download|show|print|go|update|delete|rename|hold|resume)\b|(?:और|फिर)\s+(?!जोड़ो|डालो)/i.test(
    text
  )
}

const LOCAL_INTENTS = new Set<ParsedCommand["intent"]>([
  "CREATE_ORDER",
  "CREATE_PRODUCT",
  "ADD_ITEM",
  "UPDATE_ITEM",
  "CORRECT_ACTION",
  "REMOVE_ITEM",
  "CLEAR_CART",
  "CANCEL_ORDER",
  "UNDO_ACTION",
  "REDO_ACTION",
])

export function needsPlanning(raw: string, parsed: ParsedCommand) {
  const text = stripWakePhrase(raw)
  const butlerHit = recognizeButler(text)
  if (
    butlerHit &&
    [
      "add",
      "remove",
      "changeQuantity",
      "followQuantity",
      "multiplyQuantity",
      "cancelCart",
      "clearCart",
      "undo",
      "redo",
      "openCart",
      "newCart",
      "renameCart",
      "listCarts",
      "showCart",
      "addProduct",
      "changePrice",
      "changeCost",
      "renameProduct",
      "changeCategory",
      "addAlias",
      "activateProduct",
      "deactivateProduct",
      "deleteProduct",
      "minStock",
      "barcode",
      "expenses",
    ].includes(butlerHit.intent) &&
    !compoundRequest(text.replace(/\band add\b/i, ""))
  ) {
    return false
  }
  if (parsed.intent === "CREATE_PRODUCT") return false
  if (
    LOCAL_INTENTS.has(parsed.intent) &&
    !compoundRequest(text.replace(/\band add\b/i, ""))
  ) {
    return false
  }
  return (
    compoundRequest(text) ||
    parsed.intent === "NEEDS_CLARIFICATION" ||
    /^(?:set|change|update|rename) (?:my|the|this|owner|shop|store|cart)\b/i.test(
      text
    ) ||
    /\b(?:theme|settings|inventory|stock|maal|expense|kharcha|catalogue|payment|batch|return|waste|damaged?|spoiled|kharaab|export|delivery|task|reminder|closing|refund|credit|udhaar|udhar|baaki|outstanding|balances?|barcode|reorder|cost|owner|my name|shop name|profit|forecast|expiry|history|dues|paid|discount|chhoot|chhut|riayat|checkout|price|daam|keemat|category|alias|rename|activate|deactivate|dashboard|invoices|customers|queue|counter|insights|hold|resume|urgent|ready|redo)\b|(?:स्टॉक|इन्वेंटरी|खर्च|बकाया|उधार|छूट|डार्क|लाइट|थीम|सेटिंग्स|रिमाइंडर|मेरा नाम)/i.test(
      text
    )
  )
}

export function confirmationWord(raw: string) {
  const text = stripWakePhrase(raw)
  if (
    /^(?:yes|confirm|yes confirm|approve|haan|han|haan karo|हां|हाँ|पुष्टि करें)[.!।]?$/i.test(
      text
    )
  )
    return true
  if (/^(?:no|cancel|stop|no thanks|nahi|nahin|नहीं|रद्द)[.!।]?$/i.test(text))
    return false
  return undefined
}

export const DEFAULT_BROWSER_VOICE = { spoken: true, language: "auto" } as const
export type BrowserVoicePreferences = {
  spoken: boolean
  language: "auto" | "en" | "hi"
}
type PreferencesStorage = Pick<Storage, "getItem" | "setItem">

export function browserVoicePreferenceKey(scope: string) {
  return scope ? "digivoice.voice.preferences." + scope : ""
}

export function readBrowserVoicePreferences(
  storage: PreferencesStorage,
  scope: string
): BrowserVoicePreferences {
  if (!scope) return { ...DEFAULT_BROWSER_VOICE }
  const raw = storage.getItem(browserVoicePreferenceKey(scope))
  if (!raw || raw.length > 100) return { ...DEFAULT_BROWSER_VOICE }
  try {
    const value = JSON.parse(raw)
    if (
      typeof value?.spoken === "boolean" &&
      ["auto", "en", "hi"].includes(value.language)
    )
      return { spoken: value.spoken, language: value.language }
  } catch {
    // Invalid stored records never enable arbitrary values.
  }
  return { ...DEFAULT_BROWSER_VOICE }
}

export function saveBrowserVoicePreferences(
  storage: PreferencesStorage,
  scope: string,
  patch: Partial<BrowserVoicePreferences>
): BrowserVoicePreferences {
  if (!scope || (patch.spoken === undefined && patch.language === undefined))
    throw Error("Your browser preferences are not ready.")
  if (
    (patch.spoken !== undefined && typeof patch.spoken !== "boolean") ||
    (patch.language !== undefined &&
      !["auto", "en", "hi"].includes(patch.language))
  )
    throw Error("Unsupported voice preference.")
  const key = browserVoicePreferenceKey(scope)
  try {
    const prior = readBrowserVoicePreferences(storage, scope)
    const next = {
      spoken: patch.spoken ?? prior.spoken,
      language: patch.language ?? prior.language,
    }
    const value = JSON.stringify(next)
    storage.setItem(key, value)
    if (storage.getItem(key) !== value) throw Error()
    return next
  } catch {
    throw Error("Voice preferences could not be saved in this browser.")
  }
}
