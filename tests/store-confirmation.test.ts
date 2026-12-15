import assert from "node:assert/strict"
import test from "node:test"
import { captureApproval, takeApproval, waitForApprovedSave } from "../lib/digivoice/store-confirmation"

test("checkout approval pins tenders and a workspace snapshot, expires, and is single-use", () => {
  const request = { orderId: "cart-a", tenders: [{ amountPaise: 500 }] }
  const reviewed = { orders: [] }
  const cell = { current: captureApproval(request, reviewed, 10) }
  request.tenders[0].amountPaise = 1
  const approval = takeApproval(cell)!
  assert.equal(approval.request.tenders[0].amountPaise, 500)
  assert.equal(approval.matches(reviewed, 11), true)
  assert.equal(approval.matches({ ...reviewed }, 11), false)
  assert.equal(approval.matches(reviewed, 300_010), false)
  assert.equal(takeApproval(cell), null)
})

test("checkout waits for real acknowledgement and fails closed", async () => {
  const issued = { ok: true, reply: "Invoice generated" }
  let finish!: (saved: boolean) => void
  const storage = new Promise<boolean>((resolve) => { finish = resolve })
  let settled = false
  const response = waitForApprovedSave(issued, () => storage).then(outcome => { settled = true; return outcome })
  await Promise.resolve()
  assert.equal(settled, false)
  finish(false)
  assert.equal((await response).ok, false)
  assert.equal(await waitForApprovedSave(issued, async () => true), issued)
  assert.equal((await waitForApprovedSave(issued, async () => { throw Error("storage") })).ok, false)
  const failed = { ok: false, reply: "Stale review" }
  assert.equal(await waitForApprovedSave(failed, async () => assert.fail("No save should run")), failed)
})

test("a reviewed split allows references but refuses substituted amounts and methods", async () => {
  const { reconcileApprovedTenders } = await import("../lib/digivoice/store-confirmation")
  const reviewed = [{ method: "upi", amountPaise: 10000 }, { method: "cash", amountPaise: 2000 }]
  const submitted = [{ method: "cash", amountPaise: 2000 }, { method: "upi", amountPaise: 10000, reference: "TEST123" }]
  assert.deepEqual(reconcileApprovedTenders(reviewed, submitted), { ok: true, tenders: submitted })
  assert.deepEqual(reconcileApprovedTenders(reviewed, [{ method: "cash", amountPaise: 12000 }]), { ok: false })
})

test("an audit-log append cannot invalidate a review of unchanged business inputs", async () => {
  const { sameReviewedLedger } = await import("../lib/digivoice/store-confirmation")
  const reviewed = { orders: [{ totalPaise: 100 }], voiceLogs: [] as string[] }
  const approval = captureApproval("generate", reviewed, 10, sameReviewedLedger)
  const afterLog = { ...reviewed, voiceLogs: ["previous order saved"] }
  assert.equal(approval.matches(afterLog, 11), true)
  assert.equal(approval.matches({ ...afterLog, orders: [{ totalPaise: 99 }] }, 11), false)
})
