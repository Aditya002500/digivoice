import { chromium } from "@playwright/test"
import assert from "node:assert/strict"
import fs from "node:fs"
import { randomUUID } from "node:crypto"
import { createAssistantInvoice } from "./hosted-assistant.mjs"
const base = process.env.TEST_MAIL_DIR
const origin = process.env.TEST_APP_URL
if (
  !base ||
  !origin ||
  !["127.0.0.1", "localhost"].includes(new URL(origin).hostname)
)
  throw Error(
    "Set TEST_MAIL_DIR and a loopback TEST_APP_URL for the disposable auth stack."
  )

const delay = (ms) => new Promise((r) => setTimeout(r, ms))
async function mailLink(email, kind) {
  for (let i = 0; i < 100; i++) {
    for (const f of fs
      .readdirSync(base)
      .filter((x) => /^mail-.*eml$/.test(x))
      .sort()
      .reverse()) {
      const body = fs
        .readFileSync(base + "/" + f, "utf8")
        .replace(/=\r?\n/g, "")
        .replaceAll("=3D", "=")
        .replaceAll("&amp;", "&")
      if (!body.includes(email)) continue
      const matches =
        body.match(
          /http:\/\/(?:127\.0\.0\.1|localhost):\d+\/auth\/v1\/verify[^\s"<>]+/g
        ) || []
      const m = matches.find((x) => x.includes("type=" + kind))
      if (m) return m
    }
    await delay(100)
  }
  throw Error("No " + kind + " verification link for test signup")
}
;(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_EXECUTABLE,
    headless: true,
  })
  try {
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 850 },
      reducedMotion: "reduce",
    })
    const page = await ctx.newPage()
    page.setDefaultTimeout(9000)
    await ctx.route("https://fonts.**", (r) => r.abort())
    const email = "dv" + Date.now() + "@example.test",
      password = randomUUID() + "-Aa1"
    const status = () => page.locator("[role=status]").allTextContents()
    await page.goto(origin)
    await page.waitForURL("**/login")
    assert.equal(
      (await ctx.request.get(origin + "/api/workspace")).status(),
      401
    )
    assert.equal(
      (
        await ctx.request.get(origin + "/api/tracking?tracking=invalid")
      ).status(),
      401
    )
    await page.getByRole("button", { name: "Create account" }).click()
    await page.getByLabel("Email", { exact: true }).fill(email)
    await page.getByLabel("Password", { exact: true }).fill(password)
    await page
      .getByRole("button", { name: "Create account", exact: true })
      .click()
    await page
      .getByText(/Check your inbox/)
      .waitFor()
      .catch(async (e) => {
        throw Error("Signup: " + (await status()) + " " + e.message)
      })
    const confirm = await mailLink(email, "signup")
    await page.goto(confirm)
    await page.getByRole("navigation", { name: "Main", exact: true }).waitFor()
    console.log("PASS real signup, SMTP verification, PKCE, protected routes")
    const api = async (method, path, body) =>
      page.evaluate(
        async ({ method, path, body }) => {
          const r = await fetch(path, {
            method,
            headers: { "Content-Type": "application/json" },
            body: body ? JSON.stringify(body) : undefined,
          })
          return [r.status, await r.text()]
        },
        { method, path, body }
      )
    const readWorkspace = async () => {
      const [code, body] = await api("GET", "/api/workspace")
      assert.equal(code, 200, "Authenticated workspace read")
      return JSON.parse(body)
    }
    const b = await createAssistantInvoice(
      page,
      async () => (await readWorkspace()).snapshot
    )
    const w = await readWorkspace()
    assert.equal(w.snapshot.invoices.length, 1)
    const order = w.snapshot.orders.find(entry => entry.id === b.orderId)
    assert.ok(order?.code)
    const reviewed = { expectedRevision: w.revision, expectedOwner: w.owner }
    const tool = async (name, args, flags = {}) => {
      const [status, body] = await api("POST", "/api/digi-ai/action", {
        ...reviewed, ...flags, tool: name, arguments: args,
      })
      return [status, JSON.parse(body)]
    }
    const [previewCode, preview] = await tool("create_delivery", { order: order.code }, { preview: true })
    assert.equal(previewCode, 200)
    assert.equal(preview.result.orderId, b.orderId)
    // Asking twice still yields the same preview because neither call creates a record.
    assert.equal((await tool("create_delivery", { order: order.code }, { preview: true }))[0], 200)
    assert.equal((await tool("create_delivery", { order: order.code }, { preview: true, expectedRevision: w.revision + 1 }))[0], 409)
    assert.equal((await tool("create_delivery", { order: order.code }, { preview: true, expectedOwner: randomUUID() }))[0], 409)
    assert.equal((await tool("create_delivery", { order: order.code }, { preview: true, confirmed: true }))[0], 400)

    const digi = page.getByRole("region", { name: "Digi" })
    if (!(await digi.isVisible())) await page.getByRole("button", { name: "Toggle Digi" }).click()
    const say = async text => {
      const input = digi.getByPlaceholder("Ask Digi — sales, stock, bills or commands")
      await input.fill(text)
      await input.press("Enter")
    }
    await say("Create tracking for order " + order.code)
    await digi.getByText("Create delivery tracking?", { exact: true }).waitFor()
    // Both review surfaces share confirmation, but the fixture explicitly uses
    // the matching screen's accessible action. No write on preview alone.
    assert.equal((await tool("create_delivery", { order: order.code }, { preview: true }))[0], 200)
    await digi.getByRole("button", { name: "Confirm shop action", exact: true }).click()
    await digi.getByText(/is tracked for .*Status: Placed/).waitFor()
    assert.equal((await tool("create_delivery", { order: order.code }, { preview: true }))[0], 409)

    await say("Update tracked delivery for order " + order.code + " to Processing")
    await digi.getByText("Move delivery to Processing?", { exact: true }).waitFor()
    const [reviewCode, stage] = await tool("update_delivery_status", { order: order.code, to: "Processing" }, { preview: true })
    assert.equal(reviewCode, 200)
    assert.equal(stage.result.current, "Placed")
    const wrongEvent = new Date(Date.parse(stage.result.eventAt) - 1).toISOString()
    assert.equal((await tool("update_delivery_status", {
      tracking: stage.result.tracking, to: "Processing", reviewedStage: "Placed", reviewedEventAt: wrongEvent,
    }, { confirmed: true }))[0], 409)
    await say("confirm")
    await digi.getByText(/moved to Processing/).waitFor()
    const savedTracking = JSON.parse((await api("GET", "/api/tracking?tracking=" + stage.result.tracking))[1])
    assert.deepEqual(savedTracking.history.map(entry => entry.status), ["Placed", "Processing"])
    assert.equal((await readWorkspace()).revision, w.revision)
    if (await digi.isVisible()) await digi.getByRole("button", { name: "Close Digi" }).click()
    console.log("PASS exact hosted delivery voice creation and update, read-only preview and stale-event rejection")
    await page
      .getByRole("navigation", { name: "Main", exact: true })
      .getByRole("button", { name: /Order queue/ })
      .click()
    await page.getByLabel("Finalized order").selectOption(b.orderId)
    await page.getByRole("button", { name: "Open or create delivery" }).click()
    await page
      .getByRole("button", { name: "Dispatched", exact: true })
      .waitFor()
    const tracking = await page.getByLabel("Tracking number").inputValue()
    assert.match(tracking, /[-]/)
    let created = await api("POST", "/api/tracking", { order: b.orderId })
    assert.equal(JSON.parse(created[1]).tracking, tracking)
    assert.equal(
      (
        await api("PATCH", "/api/tracking", {
          tracking,
          from: "Placed",
          to: "Delivered",
        })
      )[0],
      400
    )
    assert.equal((await api("GET", "/api/tracking?tracking=incorrect"))[0], 400)
    assert.equal(
      (
        await api("PATCH", "/api/tracking", {
          tracking,
          from: "Placed",
          to: "Processing",
        })
      )[0],
      409
    )
    await page.reload()
    assert.equal(
      JSON.parse((await api("GET", "/api/tracking?tracking=" + tracking))[1])
        .history.length,
      2
    )
    console.log(
      "PASS protected delivery creation, tracking ID reuse, history, reload, invalid transitions"
    )
    await page
      .getByRole("navigation", { name: "Main", exact: true })
      .getByRole("button", { name: "Invoices", exact: true })
      .click()
    await page.getByRole("textbox", { name: "Customer email" }).fill(email)
    await page.getByRole("button", { name: "Review Gmail draft" }).click()
    const draft = ctx.waitForEvent("request", (request) =>
      request.url().startsWith("https://mail.google.com/mail/?")
    )
    await ctx.route("https://mail.google.com/**", (route) =>
      route.fulfill({ body: "Gmail compose test" })
    )
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Open Gmail" })
      .click()
    const fields = new URL((await draft).url()).searchParams
    assert.equal(fields.get("to"), email)
    assert.ok(fields.get("su").includes(b.number))
    assert.ok(fields.get("body").includes("₹199.50"))
    console.log("PASS Gmail compose fields from the persisted invoice")
    // Stop browser autosaves before probing exact optimistic-write revisions.
    // Closing pages preserves this context's authenticated request cookie jar.
    await Promise.all(ctx.pages().map((openPage) => openPage.close()))
    const currentWorkspace = async () => {
      const response = await ctx.request.get(origin + "/api/workspace")
      assert.equal(response.status(), 200)
      return response.json()
    }
    const putWorkspace = async (data) => {
      const response = await ctx.request.put(origin + "/api/workspace", {
        data,
        headers: { Origin: origin },
      })
      return [response.status(), await response.text()]
    }
    const current = await currentWorkspace()
    assert.ok(current.revision > 0)
    const [wrongOwner, wrongOwnerReason] = await putWorkspace({
      revision: current.revision,
      owner: "different-user",
      snapshot: current.snapshot,
    })
    assert.equal(wrongOwner, 409)
    assert.match(wrongOwnerReason, /Account changed/i)
    const [stale, staleReason] = await putWorkspace({
      revision: current.revision - 1,
      owner: current.owner,
      snapshot: current.snapshot,
    })
    assert.equal(stale, 409)
    assert.match(staleReason, /Another device saved/i)
    const freshReview = await currentWorkspace()
    const dirty = structuredClone(freshReview.snapshot)
    const invoiceToAlter = dirty.invoices.find((line) => line.id === b.id)
    assert.ok(invoiceToAlter)
    invoiceToAlter.totalPaise++
    const [tamper] = await putWorkspace({
      revision: freshReview.revision,
      snapshot: dirty,
      owner: freshReview.owner,
    })
    assert.equal(tamper, 422)
    const unmodified = await currentWorkspace()
    assert.equal(unmodified.revision, freshReview.revision)
    assert.equal(
      unmodified.snapshot.invoices.find((line) => line.id === b.id)?.totalPaise,
      19950
    )
    console.log("PASS wrong owner, stale revision, and altered invoice rejection")
    // Separate cookie jars exercise login and recovery for the same real local account.
    const next = await browser.newContext()
    const p = await next.newPage()
    await p.goto(origin + "/login")
    await p.getByLabel("Email", { exact: true }).fill(email)
    await p.getByLabel("Password", { exact: true }).fill("invalid-password")
    await p.getByRole("button", { name: "Sign in", exact: true }).click()
    await p.getByText(/Invalid login credentials/i).waitFor()
    await p.getByRole("button", { name: "Forgot password?" }).click()
    await p.getByLabel("Email", { exact: true }).fill(email)
    await p.getByRole("button", { name: "Send reset link" }).click()
    await p.getByText(/check your inbox/i).waitFor()
    await p.goto(await mailLink(email, "recovery"))
    await p.getByRole("heading", { name: "Save new password" }).waitFor()
    const replacement = password + "-updated"
    await p.getByLabel("Password", { exact: true }).fill(replacement)
    await p.getByRole("button", { name: "Save new password" }).click()
    await p.getByRole("navigation", { name: "Main", exact: true }).waitFor()
    const fresh = await browser.newContext({
      viewport: { width: 1440, height: 850 },
    })
    const pp = await fresh.newPage()
    await pp.goto(origin + "/login")
    await pp.getByLabel("Email", { exact: true }).fill(email)
    await pp.getByLabel("Password", { exact: true }).fill(replacement)
    await pp.getByRole("button", { name: "Sign in", exact: true }).click()
    await pp.getByRole("navigation", { name: "Main", exact: true }).waitFor()
    console.log(
      "PASS reset email, recovery callback, password update, invalid and valid password login"
    )
    await pp.close()
    const actionApi = (body) =>
      fresh.request.post(origin + "/api/digi-ai/action", {
        data: body,
        headers: { Origin: origin },
      })
    const readFresh = async () => {
      const response = await fresh.request.get(origin + "/api/workspace")
      assert.equal(response.status(), 200, "Authenticated action workspace read")
      return response.json()
    }
    const review = await readFresh()
    const title = "Hosted fixture priority " + randomUUID()
    const action = {
      tool: "add_priority_item",
      arguments: { title, priority: "HIGH" },
      expectedRevision: review.revision,
      expectedOwner: review.owner,
      confirmed: true,
    }
    const unconfirmed = await actionApi({ ...action, confirmed: false })
    assert.equal(unconfirmed.status(), 400)
    assert.equal((await unconfirmed.json()).code, "confirmation_required")
    const savedAction = await actionApi(action)
    assert.equal(savedAction.status(), 200)
    assert.equal((await savedAction.json()).revision, review.revision + 1)
    const replay = await actionApi(action)
    assert.equal(replay.status(), 409)
    assert.equal((await replay.json()).code, "revision_conflict")
    const rejectedTitle = "Hosted fixture wrong owner " + randomUUID()
    const wrongActionOwner = await actionApi({
      ...action,
      expectedOwner: "different-user",
      expectedRevision: review.revision + 1,
      arguments: { title: rejectedTitle, priority: "HIGH" },
    })
    assert.equal(wrongActionOwner.status(), 409)
    assert.equal((await wrongActionOwner.json()).code, "revision_conflict")
    const after = await readFresh()
    assert.equal(after.revision, review.revision + 1)
    assert.equal(after.snapshot.tasks.filter((task) => task.title === title).length, 1)
    assert.ok(!after.snapshot.tasks.some((task) => task.title === rejectedTitle))
    console.log("PASS confirmed Digi AI write once; replay and changed owner rejected")
    const logoutPage = await fresh.newPage()
    await logoutPage.goto(origin)
    await logoutPage.getByRole("navigation", { name: "Main", exact: true }).waitFor()
    const drop = logoutPage.locator('button[aria-haspopup="menu"]').last()
    await drop.click()
    const signout = logoutPage.getByRole("menuitem", { name: /Sign out/ })
    await signout.click()
    await logoutPage.waitForURL("**/login")
    assert.equal(
      (await fresh.request.get(origin + "/api/workspace")).status(),
      401
    )
    console.log("PASS logout revokes workspace access")
  } finally {
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
