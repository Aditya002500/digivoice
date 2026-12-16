import assert from "node:assert/strict"
import test from "node:test"
import { findInvoiceForNavigation, focusedInvoice, parseInvoiceNavigation } from "../lib/digi-ai/invoice-navigation"
import { createSeedState } from "../lib/digivoice/seed"

test("exact navigation commands have no suffix, latest, or compound fallback", () => {
  assert.deepEqual(parseInvoiceNavigation("Hey Digi, open invoice shop-2026-219?"), { number: "SHOP-2026-219" })
  assert.deepEqual(parseInvoiceNavigation("बिल SHOP-२०२६-२१९ खोलो"), { number: "SHOP-2026-219" })
  assert.deepEqual(parseInvoiceNavigation("Open invoice 219"), { number: null })
  assert.deepEqual(parseInvoiceNavigation("Open invoice latest"), { number: null })
  assert.equal(parseInvoiceNavigation("Open invoices"), null)
  assert.equal(parseInvoiceNavigation("Open invoice register"), null)
  assert.deepEqual(parseInvoiceNavigation("Open invoice number SHOP-2026-219"), { number: "SHOP-2026-219" })
  assert.deepEqual(parseInvoiceNavigation("Open invoice SHOP-2026-219 and send it"), { number: null })
  assert.deepEqual(parseInvoiceNavigation("Open invoice for Meena"), { number: null })
})

test("invoice focus rejects ambiguous numbers and stale records without choosing the first invoice", () => {
  const { invoices } = createSeedState()
  const target = invoices.at(-1)!
  const focus = { token: 1, id: target.id, number: target.number, scope: "a", owner: "owner-a" }
  assert.equal(focusedInvoice(invoices, focus, "a", "owner-a"), target)
  assert.equal(focusedInvoice(invoices, focus, "a", "owner-b"), undefined)
  assert.equal(focusedInvoice(invoices, focus, "b", "owner-a"), undefined)
  assert.equal(focusedInvoice(invoices.slice(0, -1), focus, "a", "owner-a"), undefined)
  assert.equal(focusedInvoice([...invoices.slice(0, -1), { ...target, id: "replacement" }], focus, "a", "owner-a"), undefined)
  assert.match(findInvoiceForNavigation([...invoices, { ...target, id: "duplicate" }], target.number).error ?? "", /More than one/)
  assert.equal(focusedInvoice([...invoices, { ...target, number: "INV-OTHER" }], focus, "a", "owner-a"), undefined)
})
