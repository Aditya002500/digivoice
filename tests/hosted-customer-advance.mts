import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { appendCustomerAdvance, parseCustomerAdvance, prepareCustomerAdvance } from "../lib/digi-ai/customer-advance"
import { createSeedState } from "../lib/digivoice/seed"
import { RETAIL_LEDGER_HEADER, RETAIL_LEDGER_VERSION, type AppState } from "../lib/digivoice/types"

const origin = process.env.TEST_APP_URL
const password = process.env.TEST_BASIC_OWNER_PASSWORD
if (!origin || !password || !/^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(origin))
  throw Error("Set loopback TEST_APP_URL and TEST_BASIC_OWNER_PASSWORD for a fresh disposable Basic-auth shop.")

const authorization = "Basic " + Buffer.from("owner:" + password).toString("base64")
function request(body?: unknown, version = RETAIL_LEDGER_VERSION, authorized = true) {
  return fetch(origin + "/api/workspace", {
    method: body === undefined ? "GET" : "PUT",
    headers: {
      "Content-Type": "application/json",
      [RETAIL_LEDGER_HEADER]: version,
      Origin: origin!,
      ...(authorized ? { Authorization: authorization } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}
async function read() {
  const response = await request()
  assert.equal(response.status, 200, await response.clone().text())
  return await response.json() as { revision: number; snapshot: AppState | null }
}
async function status(response: Promise<Response>, expected: number) {
  const result = await response
  assert.equal(result.status, expected, await result.text())
}

assert.equal((await read()).snapshot, null, "Refusing to write over an existing workspace")
await status(request(undefined, RETAIL_LEDGER_VERSION, false), 401)
const phone = "9876543001"
const base: AppState = {
  ...createSeedState(), products: [], orders: [], invoices: [], payments: [], voiceLogs: [],
  tasks: [], emailEvents: [], dailySales: [], activeOrderId: "", stockChanges: [], closings: [],
  customers: [{ name: "Synthetic advance QA", phone }],
}
const parsed = parseCustomerAdvance(`Record advance of ₹500.25 for customer phone ${phone} via card reference QA-ADVANCE-001`)
assert.ok(parsed && !("message" in parsed))
await status(request({ revision: 0, snapshot: base }), 200)
await status(request(undefined, "2"), 200)
const { entry } = prepareCustomerAdvance(base, parsed, randomUUID(), Date.now())
const staged = appendCustomerAdvance(base, entry)
const prior = { revision: 1, snapshot: staged }
await status(request(prior, "2"), 409)
await status(request({ ...prior, snapshot: { ...staged, customerAdvances: [{ ...entry, receiptConfirmed: false }] } }), 422)
await status(request({ ...prior, snapshot: { ...staged, customerAdvances: [{ ...entry, createdAt: "2026-01-01T00:00:00.000Z" }] } }), 422)
assert.equal((await read()).revision, 1)
const race = await Promise.all([request(prior), request(prior)])
assert.deepEqual(race.map(response => response.status).sort(), [200, 409])
await status(request(undefined, "2"), 409)
await status(request({ revision: 2, snapshot: base }), 422)
await status(request(prior), 409)
const saved = await read()
assert.equal(saved.revision, 2)
assert.deepEqual(saved.snapshot, JSON.parse(JSON.stringify(staged)))
console.log("PASS real HTTP + PostgreSQL: authentication, legacy version gate, unconfirmed/old receipt refusal, one winner at exact revision, append-only reload, zero invoice changes")
