import { extractQuantity } from "../digivoice/parser"
import { operation, type Operation } from "./voice-tools"

export function namedCartAdd(text: string): Operation[] | null {
  const lat = text.replace(/[०-९]/gu, digit => String(digit.charCodeAt(0) - 0x966))
  const forward = /^(?:add|put) (.+?) (?:to|in|into) (?:the )?(?:order|cart) (.*)$/iu.exec(lat)
  const reverse = /^(?:order|cart|ऑर्डर|कार्ट) (\S+) (?:mein|me|में) (.+?) (?:jod do|jodo|dalo|daalo|जोड़ो|डालो|जोड़ दो)$/iu.exec(lat)
  if (!forward && !reverse) return null
  const code = (forward?.[2] ?? reverse![1]).trim().toUpperCase()
  // "Add rice to the cart" remains the existing active-cart command.
  const ask = (question: string): Operation[] => [{ tool: "clarify", question }]
  if (!/^ORD-[0-9]{4,12}$/.test(code))
    return ask("Give one full order number, such as ORD-1049. No cart was changed.")
  const source = forward?.[1] ?? reverse![2]
  const parts = source.split(/,\s*(?:(?:and|aur|और)\s+)?|\s+(?:and|aur|और)\s+/iu)
  if (parts.length > 8) return ask("Add up to eight named items per request.")
  const steps: Operation[] = []
  for (const raw of parts) {
    let part = raw.trim()
    // Translate only leading quantity words/units; leave catalogue names intact.
    part = part.replace(/^(एक|दो|तीन|चार|पाँच|पांच|छह|सात|आठ|नौ|दस|आधा|डेढ़)(?= )/u, q =>
      ({एक:"1",दो:"2",तीन:"3",चार:"4",पाँच:"5",पांच:"5",छह:"6",सात:"7",आठ:"8",नौ:"9",दस:"10",आधा:"0.5",डेढ़:"1.5"})[q] ?? q)
    part = part.replace(/^(\d+(?:\.\d{1,3})?)\s+(किलो|ग्राम|लीटर|मिलीलीटर|पैकेट|पीस)(?= )/u, (_, qty, unit) =>
      qty + " " + (({किलो:"kg",ग्राम:"g",लीटर:"litre",मिलीलीटर:"ml",पैकेट:"packet",पीस:"piece"} as Record<string,string>)[unit]))
    if (/^(?:[+-]|\d+\.\d{4,})|[\r\n;:“”]/u.test(part))
      return ask("Give a positive quantity with up to three decimal places for every item.")
    const measured = extractQuantity(part)
    if (!measured.matched || !part.toLowerCase().startsWith(measured.matched.toLowerCase()) ||
        !/^\s/u.test(part.slice(measured.matched.length)))
      return ask("Give a quantity and exact product name for each item, such as 2 kg Basmati Rice.")
    const product = part.slice(measured.matched.length).trim().replace(/^of\s+/iu, "")
    const op = operation.safeParse({
      tool: "cart_item", mode: "add", order: code, product, quantity: measured.quantity,
      ...(measured.unit ? { unit: measured.unit } : {}),
    })
    if (!op.success || measured.quantity === undefined)
      return ask("Give a quantity and exact product name for each item.")
    steps.push(op.data)
  }
  return steps
}

export function correctNamedCartAdd(raw: string, steps: Operation[]): Operation[] | { error: string } | undefined {
  const basket = steps.filter((op): op is Extract<Operation, { tool: "cart_item" }> =>
    op.tool === "cart_item" && op.mode === "add" && Boolean(op.order))
  if (!basket.length || basket.length !== steps.length) return
  const text = raw.trim().replace(/^actually[, ]+|[?.!।]+$/giu, "")
  const match = /^(?:change|set) (.+?) to (.+)$/iu.exec(text)
    ?? /^make (.+?) (\d.*)$/iu.exec(text)
  if (!match) return
  const name = match[1].normalize("NFC").trim().toLowerCase()
  const lines = basket.filter(step => step.product.normalize("NFC").trim().toLowerCase() === name)
  if (lines.length !== 1) return { error: "Name exactly one item in the reviewed basket to correct. Nothing changed." }
  const line = lines[0]
  const value = match[2].trim()
  if (/^[+-]|^\d+\.\d{4,}/u.test(value)) return { error: "Give a positive quantity with up to three decimal places for the reviewed item." }
  const quantity = extractQuantity(value)
  if (!quantity.quantity || value.toLowerCase() !== quantity.matched.toLowerCase())
    return { error: "Give only the new quantity and unit, for example: Change Basmati Rice to 3 kg." }
  if (!quantity.unit && !line.unit)
    return { error: "Include the unit in the correction so the updated quantity is clear." }
  const changed = operation.safeParse({ ...line, quantity: quantity.quantity, unit: quantity.unit ?? line.unit })
  if (!changed.success) return { error: "That quantity cannot be used for this basket." }
  return steps.map(op => op === line ? changed.data : op)
}
