import assert from "node:assert/strict"
import test from "node:test"
import { parseCsvReport, prepareCsvReport } from "../lib/digi-ai/csv-reports"
import { createSeedState } from "../lib/digivoice/seed"

test("CSV accepts exact local targets only, never guesses an omitted period, and leaves JSON/PDF alone", () => {
  assert.deepEqual(parseCsvReport("Download inventory as CSV!"), { report: "inventory" })
  assert.deepEqual(parseCsvReport("aaj ki sales csv download karo"), { report: "sales", period: "today" })
  assert.deepEqual(parseCsvReport("Download sales report as CSV for last month"),
    parseCsvReport("Download sales CSV"))
  assert.deepEqual(parseCsvReport("Download sales CSV for yesterday"), { report: "sales", period: "yesterday" })
  for (const text of [
    "Email sales CSV for today", "Download customer CSV",
    "Download inventory CSV and export sales", "Download sales CSV for today and email it",
    "Download inventory CSV from another shop",
  ]) assert.ok("message" in parseCsvReport(text)!)
  assert.equal(parseCsvReport("Download inventory JSON"), null)
  assert.equal(parseCsvReport("Download invoice INV-1042 as PDF"), null)
})

test("inventory CSV omits inactive rows and unallowed fields and neutralizes spreadsheet formulas", () => {
  const p = createSeedState().products[0]!
  const state = { orders: [], products: [
    { ...p, id: "sample", name: '  ＝7+9,"मूंग"\nbeans', stock: 0, stockUnit: "kg" as const,
      pricePaise: 1234, unit: "kg" as const, active: true, supplier: "PRIVATE_SUPPLIER" },
    { ...p, id: "private-inactive", active: false },
    ...["-1+2", "+1+2", "@SUM(1)", "\t123", "\u200B =0"].map((name,index) => (
      { ...p, id: "test-" + index, name, active: true }
    )),
  ] }
  const r = prepareCsvReport(state, { report: "inventory" })
  assert.equal(r.filename, "inventory.csv")
  assert.ok(r.body.startsWith('product_id,name,unit,price_paise,stock,stock_unit\r\nsample,"\'  ＝7+9,""मूंग""\nbeans",kg,1234,0,kg\r\n'))
  for (const row of state.products.slice(2)) assert.ok(r.body.includes(row.id + ",'" + row.name + ","))
  assert.doesNotMatch(r.body, /PRIVATE_SUPPLIER|private-inactive/)
})

test("sales CSV is aggregated and ends at review time with exact IST day boundary", () => {
  const o = createSeedState().orders[0]!
  const order = (at: string, totalPaise: number) => ({ ...o, status: "FINALIZED" as const, finalizedAt: at, totalPaise,
    customerName: "PRIVATE_NAME", customerPhone: "9000000000", customerEmail: "buyer@example.test" })
  const before = order("2026-12-15T18:29:59.999Z", 990000)
  const edge = order("2026-12-15T18:30:00.000Z", 12345)
  const returned = order("2026-12-15T18:31:00.000Z", 0)
  const future = order("2026-12-15T18:32:00.001Z", 4800)
  const state = { products: [], orders: [before, edge, returned, future, order("invalid", 100000),
    { ...edge, status: "CANCELLED" as const }] }
  const now = Date.parse("2026-12-15T18:32:00.000Z")
  const report = prepareCsvReport(state, { report: "sales", period: "today" }, now)
  assert.equal(report.filename, "sales-today.csv")
  assert.equal(report.istDay, "2026-12-16")
  assert.equal(report.body, "period,as_of_ist_date,bill_count,billed_total_paise\r\ntoday,2026-12-16,2,12345\r\n")
  assert.match(prepareCsvReport(state, { report: "sales", period: "yesterday" }, now).body, /yesterday,2026-12-16,1,990000/)
  assert.throws(() => prepareCsvReport({ ...state, orders: [{ ...edge, totalPaise: NaN }] }, { report: "sales", period: "all" }, now), /invalid/)
})
