import type { AppState, Order } from "../digivoice/types"
import type { Localized } from "./butler-responses"
import { stripWakePhrase } from "./wake"

const fullCode = /^ORD-[0-9]{4,12}$/i
const stage: Record<NonNullable<Order["delivery"]>, Localized> = {
  Preparing: ["Preparing", "Taiyaari chal rahi hai", "तैयारी चल रही है"],
  Dispatched: ["Dispatched", "Bhej diya gaya hai", "भेज दिया गया है"],
  Delivered: ["Delivered", "Pahunch gaya hai", "पहुँचा दिया गया है"],
}

const prefix = [
  /^(?:what is (?:the )?|show (?:me )?(?:the )?|check (?:the )?)?(?:order )?delivery status(?: (?:of |for )?(?:the )?(?:order(?: number)? )?(.*))?$/iu,
  /^(?:delivery|डिलीवरी) (?:status|स्टेटस)(?: (.*))?$/iu,
  /^(?:ऑर्डर|आर्डर) (\S+) की डिलीवरी (?:स्थिति|बताओ|बताइए|दिखाओ)(?: (?:बताओ|बताइए|दिखाओ))?$/u,
  /^(?:(?:ऑर्डर|आर्डर) की )?डिलीवरी (?:स्थिति|स्टेटस)(?: (.*))?$/u,
  /^(?:order )?(\S+) (?:delivery status|ka delivery status|ki delivery status|की डिलीवरी स्थिति)(?: (?:dikhao|batao|बताओ|बताइए|दिखाओ))?$/iu,
  /^(?:has|was|is) (?:order )?(ORD-\S+) (?:been )?(?:dispatched|delivered) (?:yet|already)$/iu,
  /^(?:has|was|is) (?:order )?(ORD-\S+) (?:been )?(?:dispatched|delivered)$/iu,
]

function normalize(raw: string) {
  return raw.normalize("NFC").replace(/[०-९]/gu, digit =>
    String(digit.charCodeAt(0) - 0x966)
  ).toUpperCase()
}

function target(raw: string): string | undefined {
  if (raw.length > 512) return undefined
  const text = stripWakePhrase(raw)
    .trim()
    .replace(/[?.!।]+$/u, "")
    .replace(/^please\s+|\s+please$/giu, "")
    .replace(/\s+/gu, " ")
    .trim()
  for (const expression of prefix) {
    const match = expression.exec(text)
    if (match) return normalize((match[1] ?? "").replace(
      /(?:^| )(?:dikhao|batao|बताओ|बताइए|दिखाओ)$/iu, ""
    ).trim())
  }
}

/** Read only the selected workspace's recorded order stage, never the live carrier tracker. */
export function readOrderDeliveryStatus(
  text: string, state: Pick<AppState, "orders">
): Localized | undefined {
  const code = target(text)
  if (code === undefined) return undefined
  if (!fullCode.test(code)) return [
    "Give one full order number, such as ORD-1049, to check its recorded delivery stage.",
    "Delivery stage ke liye ek poora order number dein, jaise ORD-1049.",
    "डिलीवरी की स्थिति जानने के लिए एक पूरा ऑर्डर नंबर दें, जैसे ORD-1049।",
  ]
  const matches = state.orders.filter(order => normalize(order.code) === code)
  if (!matches.length) return [
    `No order ${code} was found in this shop. No other order was checked.`,
    `Is dukaan mein order ${code} nahi mila. Kisi aur order ko check nahi kiya.`,
    `इस दुकान में ऑर्डर ${code} नहीं मिला। कोई दूसरा ऑर्डर नहीं देखा गया।`,
  ]
  const order = matches[0]
  if (matches.length !== 1 || state.orders.some(other => other !== order && other.id === order.id)) {
    return [
      `Order ${code} isn't unique. Check the order register before using this number.`,
      `Order ${code} ek se zyada records se milta hai. Order register mein dekhein.`,
      `ऑर्डर ${code} एक से ज़्यादा रिकॉर्ड से मिलता है। ऑर्डर रजिस्टर में जाँचें।`,
    ]
  }
  if (order.status === "CANCELLED") return [
    `Order ${code} is cancelled. No active delivery stage is reported.`,
    `Order ${code} cancel ho gaya hai. Iski active delivery stage nahi hai.`,
    `ऑर्डर ${code} रद्द है। इसकी कोई सक्रिय डिलीवरी स्थिति नहीं है।`,
  ]
  const value = order.delivery
  const label = value && Object.hasOwn(stage, value) ? stage[value] : undefined
  if (!label) return [
    `Order ${code} has no verified delivery stage recorded in this shop.`,
    `Order ${code} ki verified delivery stage is dukaan mein darj nahi hai.`,
    `ऑर्डर ${code} की पुष्टि की हुई डिलीवरी स्थिति इस दुकान में दर्ज नहीं है।`,
  ]
  return [
    `Order ${code} · Recorded delivery stage: ${label[0]}. This isn't live carrier tracking.`,
    `Order ${code} · Darj delivery stage: ${label[1]}. Yeh live tracking nahi hai.`,
    `ऑर्डर ${code} · दर्ज डिलीवरी स्थिति: ${label[2]}। यह लाइव ट्रैकिंग नहीं है।`,
  ]
}
