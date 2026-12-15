import assert from "node:assert/strict"
import test from "node:test"
import { parseCommand, parseProductCreation } from "../lib/digivoice/parser"

const blankCart = { products: [], orders: [], activeOrderId: "" }

test("spoken supplier wording reaches the production CREATE_PRODUCT fields", () => {
  for (const phrase of [
    "Supplier name is Green Valley Farms",
    "supplied by Green Valley Farms",
    "vendor name: Green Valley Farms",
    "distributor is Green Valley Farms",
    "सप्लायर Green Valley Farms",
    "आपूर्तिकर्ता का नाम है Green Valley Farms",
  ]) {
    const prompt = `Hey Digi, add a new product named Organic Honey, selling price 350 rupees per unit, purchase price 250 rupees, available stock 20 units, category groceries, ${phrase}.`
    const parsed = parseCommand(prompt, blankCart)
    assert.deepEqual(
      [parsed.intent, parsed.productName, parsed.supplier, parsed.unitPricePaise, parsed.costPaise, parsed.stock, parsed.category],
      ["CREATE_PRODUCT", "Organic Honey", "Green Valley Farms", 35000, 25000, 20, "groceries"], phrase,
    )
  }
})

test("supplier spelling is not changed by unrelated Hindi command normalization", () => {
  const parsed = parseCommand(
    "Create product Farm Curd at 60 per packet supplied by दूध मंडी.",
    blankCart
  )
  assert.equal(parsed.intent, "CREATE_PRODUCT")
  assert.equal(parsed.supplier, "दूध मंडी")
})

test("quoted supplier names cannot populate neighbouring product fields", () => {
  const parsed = parseProductCreation(
    'New product named Honey, supplier is "Green Valley, Stock 99 HSN 9999 Vendor Ltd", selling price 350 per unit, stock 20 units, HSN 0123, aliases flower honey and madhu.'
  )
  assert.equal(parsed?.supplier, "Green Valley, Stock 99 HSN 9999 Vendor Ltd")
  assert.equal(parsed?.stock, 20)
  assert.equal(parsed?.hsn, "0123")
  assert.deepEqual(parsed?.aliases, ["flower honey", "madhu"])
  assert.equal(parseProductCreation("New product named Stock Tea at 45 per unit supplied by Low Stock Traders.")?.supplier, "Low Stock Traders")
  assert.equal(parseProductCreation("New product named Supplier Choice Soap at 45 per unit.")?.supplier, undefined)
  for (const name of ["Organic Vendor Granola", "Organic Supplier Choice Soap"]) {
    const product = parseProductCreation(`New product named ${name}, selling price 45 per unit.`)
    assert.equal(product?.name, name)
    assert.equal(product.supplier, undefined)
  }
})

test("missing, corrupt, unbounded and duplicate supplier clauses do not create a product", () => {
  for (const phrase of [
    "supplied by", 'supplier name is ""', "vendor: ; stock 20 units",
    "supplier: Green, supplied by Blue", "supplier Green and vendor Blue",
    'supplier "Unclosed, price 99 per unit', "supplier: " + "X".repeat(121),
    "supplier: Green\u0000Valley",
  ]) {
    const prompt = `Create product Honey at 350 per unit, ${phrase}`
    assert.equal(parseProductCreation(prompt), null, phrase)
    assert.notEqual(parseCommand(prompt, blankCart).intent, "CREATE_PRODUCT", phrase)
  }
})
