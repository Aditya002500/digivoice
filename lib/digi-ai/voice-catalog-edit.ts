import { convertQuantity, UNIT_META } from "../digivoice/billing"
import type { AppState, Unit } from "../digivoice/types"
import { operation, type Operation } from "./voice-tools"
import { stripWakePhrase } from "./wake"

const fields = {
  "selling price": "price",
  price: "price",
  "बिक्री कीमत": "price",
  "कीमत": "price",
  category: "category",
  "श्रेणी": "category",
  "reorder level": "minimumStock",
  "low-stock threshold": "minimumStock",
  "low stock threshold": "minimumStock",
  "minimum stock": "minimumStock",
  "न्यूनतम स्टॉक": "minimumStock",
} as const
type Field = (typeof fields)[keyof typeof fields]
export type VoiceCatalogueEdit =
  | { field: Field; selector: string; value: string }
  | { error: string }

const examples = "Name one exact catalogue product and one change. For example: Set price of Basmati Rice to ₹125 per kg."
const fieldPattern = Object.keys(fields).join("|")
const english = new RegExp(
  `^(?:set|change|update) (?:the )?(?:catalogue )?(${fieldPattern}) (?:of|for|on) (.+?) to (.+)$`, "iu"
)
const mixed = new RegExp(
  `^(.+?) (?:ka|ki|ke|का|की|के) (${fieldPattern}) (.+?) (?:karo|kar do|rakho|करो|कर दो|रखो)$`, "iu"
)
const intent = new RegExp(`^(?:set|change|update) (?:the )?(?:catalogue )?(?:${fieldPattern})(?: (?:of|for|on)(?: |$)|$)`, "iu")
const unitAliases: Readonly<Record<string, Unit>> = {
  kg: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", kilograms: "kg", किलो: "kg", किलोग्राम: "kg",
  g: "g", gram: "g", grams: "g", ग्राम: "g",
  l: "litre", litre: "litre", litres: "litre", liter: "litre", liters: "litre", लीटर: "litre",
  ml: "ml", millilitre: "ml", millilitres: "ml", milliliter: "ml", milliliters: "ml", मिलीलीटर: "ml",
  pc: "piece", pcs: "piece", piece: "piece", pieces: "piece", पीस: "piece",
  dozen: "dozen", दर्जन: "dozen", packet: "packet", packets: "packet", पैकेट: "packet",
  box: "box", boxes: "box", bundle: "bundle", bundles: "bundle",
}

function latinDigits(text: string) {
  return text.replace(/[०-९]/gu, digit => String(digit.charCodeAt(0) - 0x966))
}

export function parseVoiceCatalogueEdit(raw: string): VoiceCatalogueEdit | undefined {
  const text = stripWakePhrase(raw).replace(/^(?:please|कृपया)\s+|\s+(?:please|कृपया)$/giu, "")
    .replace(/[?!।.]+$/u, "").replace(/[ \t]+/gu, " ").trim()
  const en = english.exec(text)
  const other = !en ? mixed.exec(text) : null
  if (!en && !other) return intent.test(text) ? { error: examples } : undefined
  const key = (en?.[1] ?? other![2]).toLowerCase() as keyof typeof fields
  const selector = (en?.[2] ?? other![1]).replace(/^product\s+/iu, "")
    .replace(/^"([^"]+)"$|^“([^”]+)”$/u, "$1$2").trim()
  const value = (en?.[3] ?? other![3]).trim()
  if (text.length > 384 || selector.length > 120 || value.length > 120 || !selector || !value ||
      /[\n\r;\u0000-\u001f\u007f]/u.test(text)) return { error: examples }
  return { field: fields[key], selector, value }
}

export function resolveExactCatalogueProduct(state: Pick<AppState, "products">, selector: string) {
  const exact = selector.trim().toLowerCase()
  const matches = state.products.filter(row =>
    [row.name, ...row.aliases, row.barcode].some(label => label?.trim().toLowerCase() === exact))
  if (!exact || !matches.length) throw Error("No exact catalogue product matched. Use its full name or saved barcode.")
  if (matches.length !== 1 || state.products.filter(row => row.id === matches[0].id).length !== 1)
    throw Error("That catalogue product is ambiguous. Use its unique barcode or full name.")
  if (!matches[0].active) throw Error("That catalogue product is inactive. No changes were made.")
  return matches[0]
}

function unitFromText(text: string | undefined) {
  if (!text) return undefined
  const key = text.toLowerCase()
  return Object.hasOwn(unitAliases, key) ? unitAliases[key] : undefined
}

/** Local catalogue edits select a verified entity before preparing the reviewed plan. */
export function prepareVoiceCatalogueEdit(
  edit: VoiceCatalogueEdit, state: Pick<AppState, "products">
): Operation[] {
  if ("error" in edit) throw Error(edit.error)
  const selected = resolveExactCatalogueProduct(state, edit.selector)
  // Preserve the literal matched name/alias/barcode, not a potentially
  // ambiguous canonical display name. Current preview and commit use one snapshot.
  const base = { tool: "edit_product", product: edit.selector, exactProductId: selected.id } as const
  let fields: object
  switch (edit.field) {
    case "price": {
      const match = /^(?:₹\s*|(?:rs\.?|inr)\s+)?(\d+(?:\.\d{1,2})?)(?:\s+(?:rupees?|रुपये|रुपए))?(?:\s*(?:per\s+|\/\s*|प्रति\s+)([\p{L}\p{M}]+))?$/iu.exec(latinDigits(edit.value))
      if (!match) throw Error("Give one non-negative selling price in rupees, with at most two decimal places.")
      if (match[2] && unitFromText(match[2]) !== selected.unit)
        throw Error("Give the selling price per " + UNIT_META[selected.unit].label + ". The selling unit won't change.")
      fields = { price: Number(match[1]) }
      break
    }
    case "category": {
      const category = edit.value.replace(/^"([^"]+)"$|^“([^”]+)”$/u, "$1$2").trim()
      if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ’'&()/+.-]{0,79}$/u.test(category) ||
          /\b(?:and then|then|and (?:delete|remove|set|change|update|add)|aur (?:hatao|badlo))\b/iu.test(category))
        throw Error("Give one category name, such as Organic grains.")
      fields = { category }
      break
    }
    case "minimumStock": {
      const match = /^(\d+(?:\.\d{1,3})?)(?:\s*([\p{L}\p{M}]+))?$/u.exec(latinDigits(edit.value))
      if (!match) throw Error("Give one non-negative threshold, optionally with the stock unit.")
      const unit = match[2] ? unitFromText(match[2]) : selected.stockUnit
      const value = Number(match[1])
      const stock = unit ? convertQuantity(value, unit, selected.stockUnit) : undefined
      if (stock === undefined || !Number.isFinite(stock) || stock > 1000000 || (value > 0 && stock === 0))
        throw Error("Give a compatible threshold up to 1,000,000 in " + UNIT_META[selected.stockUnit].label + ".")
      // minimumStock is the canonical threshold used by low-stock and forecast logic.
      fields = { minimumStock: stock }
      break
    }
  }
  const op = operation.safeParse({ ...base, ...fields })
  if (!op.success) throw Error("That catalogue value is outside the supported range.")
  return [op.data]
}
