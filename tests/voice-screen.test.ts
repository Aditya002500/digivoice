import assert from "node:assert/strict"
import { test } from "node:test"
import { parseVoiceScreen } from "../lib/digi-ai/voice-screen"

test("voice opens all eight real screens by their existing aliases", () => {
  for (const [phrase, view] of [
    ["Open dashboard", "dashboard"], ["Go to billing counter", "counter"],
    ["Open order queue", "queue"], ["Switch to inventory tab", "catalogue"],
    ["Show invoice register", "invoices"], ["customer 360 kholo", "customers"],
    ["रिपोर्ट खोलो", "insights"], ["Hey Digi, open settings please.", "settings"],
  ]) assert.deepEqual(parseVoiceScreen(phrase, "dashboard"), { view }, phrase)
})

test("voice selects allowlisted queue, invoice, customer, analytics and catalogue filters", () => {
  assert.deepEqual(parseVoiceScreen("Switch to urgent tab", "queue"), { view: "queue", selection: "urgent" })
  assert.deepEqual(parseVoiceScreen("Open Ready tab in queue", "dashboard"), { view: "queue", selection: "ready" })
  assert.deepEqual(parseVoiceScreen("Show held orders", "dashboard"), { view: "queue", selection: "hold" })
  assert.deepEqual(parseVoiceScreen("Show unsent invoices", "counter"), { view: "invoices", selection: "unsent" })
  assert.deepEqual(parseVoiceScreen("Switch to recorded sends tab", "invoices"), { view: "invoices", selection: "sent" })
  assert.deepEqual(parseVoiceScreen("Show repeat buyers", "counter"), { view: "customers", selection: "repeat" })
  assert.deepEqual(parseVoiceScreen("Switch to has dues filter", "customers"), { view: "customers", selection: "dues" })
  assert.deepEqual(parseVoiceScreen("Open insights this month tab", "dashboard"), { view: "insights", selection: "month" })
  assert.deepEqual(parseVoiceScreen("इस हफ्ते टैब खोलो", "insights"), { view: "insights", selection: "week" })
  assert.deepEqual(parseVoiceScreen("Show dairy category", "counter"), { view: "catalogue", selection: "dairy" })
})

test("unsupported filters do not reroute payments, exact document reads, reports or voice modes", () => {
  assert.ok("error" in parseVoiceScreen("Switch to unknown tab", "queue")!)
  for (const phrase of [
    "Open Commands tab", "Show category mix", "Open invoice INV-20261216-001",
    "Show yesterday sales", "Mark order ORD-1034 as ready", "Add 1 kg rice",
    "Change theme to dark", "Open settings and delete everything",
  ]) assert.equal(parseVoiceScreen(phrase, "queue"), undefined, phrase)
})
