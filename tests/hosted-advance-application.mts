import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { appendAdvanceApplication, appendCustomerAdvance, prepareAdvanceApplication } from "../lib/digi-ai/customer-advance"
import { invoiceDues } from "../lib/digivoice/billing"
import { createSeedState } from "../lib/digivoice/seed"
import { createInvoiceFor } from "../lib/digivoice/transactions"
import { RETAIL_LEDGER_HEADER, RETAIL_LEDGER_VERSION, type AppState } from "../lib/digivoice/types"

const origin = process.env.TEST_APP_URL
const password = process.env.TEST_BASIC_OWNER_PASSWORD
if (!origin || !password || !/^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(origin))
  throw Error("Set loopback TEST_APP_URL and TEST_BASIC_OWNER_PASSWORD for a fresh disposable shop.")
const auth = "Basic " + Buffer.from("owner:" + password).toString("base64")
function request(body?: unknown, version = RETAIL_LEDGER_VERSION, authorized = true) {
  return fetch(origin + "/api/workspace", {
    method: body === undefined ? "GET" : "PUT",
    headers: { "Content-Type": "application/json", [RETAIL_LEDGER_HEADER]: version, Origin: origin!,
      ...(authorized ? { Authorization: auth } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}
async function read() {
  const response = await request()
  assert.equal(response.status, 200, await response.clone().text())
  return response.json() as Promise<{ revision: number; snapshot: AppState | null }>
}
async function status(response: Promise<Response>, wanted: number) {
  const result = await response
  assert.equal(result.status, wanted, await result.text())
}
assert.equal((await read()).snapshot, null, "Refusing to write over an existing workspace")
await status(request(undefined, RETAIL_LEDGER_VERSION, false), 401)
const phone = "9876543001"
const name = "Synthetic Advance QA"
const seed = createSeedState()
const draft = seed.orders.find(row => row.id === "ord-kavita")!
const base: AppState = {
  ...seed, orders: [{ ...draft, customerName: name, customerPhone: phone }], invoices: [], payments: [],
  voiceLogs: [], tasks: [], emailEvents: [], dailySales: [], activeOrderId: draft.id, stockChanges: [], closings: [],
  customers: [{ name, phone }],
}
await status(request({ revision: 0, snapshot: base }), 200)
const sale = createInvoiceFor(base, draft.id, [])
assert.ok(sale.invoice)
const invoice = sale.invoice
await status(request({ revision: 1, snapshot: sale.state }), 200)
const deposited = appendCustomerAdvance(sale.state, {
  id: randomUUID(), phone, customerName: name, method: "upi", amountPaise: 50025,
  reference: "QA-APPLY-HOSTED", receiptConfirmed: true, createdAt: new Date().toISOString(),
})
await status(request({ revision: 2, snapshot: deposited }, "3"), 200)
await status(request(undefined, "3"), 200)
const { entry } = prepareAdvanceApplication(deposited, { invoiceNumber: invoice.number, amountPaise: 10025 }, randomUUID(), Date.now())
const applied = appendAdvanceApplication(deposited, entry)
const write = { revision: 3, snapshot: applied }
await status(request(write, "3"), 409)
await status(request({ ...write, snapshot: { ...applied, customerAdvanceApplications: [{ ...entry, amountPaise: 60000 }] } }), 422)
const competing = await Promise.all([request(write), request(write)])
assert.deepEqual(competing.map(response => response.status).sort(), [200, 409])
await status(request(undefined, "3"), 409)
await status(request({ revision: 4, snapshot: deposited }), 422)
const persisted = await read()
assert.equal(persisted.revision, 4)
assert.deepEqual(persisted.snapshot, JSON.parse(JSON.stringify(applied)))
assert.equal(invoiceDues(persisted.snapshot!.invoices, persisted.snapshot!.payments, persisted.snapshot!.customerAdvanceApplications).get(invoice.id), invoice.totalPaise - 10025)
console.log("PASS PostgreSQL and HTTP: exact saved application, one winner under competing revisions, tamper and old client refusal, unchanged payment receipts")
