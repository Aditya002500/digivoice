import { expect, test, type Page } from "@playwright/test"
import type { AppState } from "../lib/digivoice/types"

const key = "digivoice.public-demo.v1"
const earlier = "SHOP-2026-0141"
const newer = "SHOP-2026-01410"
const removed = "SHOP-2026-0190"
const ambiguous = "SHOP-2026-0888"

const state = (page: Page) =>
  page.evaluate<AppState | null, string>((storage) =>
    JSON.parse(localStorage.getItem(storage) ?? "null")?.state ?? null,
  key)
const conversation = (page: Page) => page.getByRole("log", { name: "Conversation history" })
const detail = (page: Page) => page.getByRole("region", { name: "Invoice detail" })
const section = (page: Page, name: string) => page.getByRole("navigation", { name: "Main", exact: true })
  .getByRole("button", { name, exact: true })

async function ask(page: Page, text: string) {
  const input = page.getByPlaceholder("Ask Digi — sales, stock, bills or commands")
  await input.fill(text)
  await input.press("Enter")
}

async function command(page: Page, text: string) {
  const digi = page.getByRole("region", { name: "Digi" })
  await digi.getByRole("textbox", { name: "Editable transcript" }).fill(text)
  await digi.getByRole("button", { name: "Run command" }).click()
}

async function seed(page: Page, conflicts = false) {
  await page.goto("/demo")
  await expect.poll(async () => (await state(page))?.invoices.length).toBeGreaterThan(1)
  await page.evaluate(({ storage, older, latest, stale, duplicate, conflicts }) => {
    const saved = JSON.parse(localStorage.getItem(storage)!)
    const app = saved.state as AppState
    const a = { ...app.invoices[0], number: older, customerName: "Older exact buyer",
      createdAt: "2026-05-01T08:00:00.000Z", emailStatus: "NOT_SENT" as const }
    const b = { ...app.invoices[1], number: latest, customerName: "Newer lookalike buyer",
      createdAt: "2026-05-02T08:00:00.000Z", emailStatus: "SENT" as const }
    app.invoices = [a, b]
    if (conflicts) app.invoices.push(
      { ...a, id: "fixture-late-delete", orderId: "fixture-legacy-c", number: stale },
      { ...a, id: "fixture-duplicate-1", orderId: "fixture-legacy-d", number: duplicate },
      { ...b, id: "fixture-duplicate-2", orderId: "fixture-legacy-e", number: duplicate.toLowerCase(),
        createdAt: "2026-04-01T08:00:00.000Z" },
    )
    localStorage.setItem(storage, JSON.stringify(saved))
  }, { storage: key, older: earlier, latest: newer, stale: removed, duplicate: ambiguous, conflicts })
  await page.reload()
  await expect(page.getByRole("region", { name: "Digi" })).toBeVisible()
  await expect.poll(async () => (await state(page))?.invoices[0]?.number).toBe(earlier)
}

async function probe(page: Page) {
  const sideEffects = { agents: [] as string[], downloads: 0, popups: 0, workspaceWrites: 0 }
  await page.route("**/api/digi-ai/**", route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (req.method() === "POST") sideEffects.agents.push(path)
    return route.fulfill({ json: { configured: !path.endsWith("/transcribe") } })
  })
  page.on("download", () => sideEffects.downloads++)
  page.on("popup", () => sideEffects.popups++)
  page.on("request", request => {
    if (request.method() === "PUT" && new URL(request.url()).pathname === "/api/workspace")
      sideEffects.workspaceWrites++
  })
  return () => expect(sideEffects).toEqual({ agents: [], downloads: 0, popups: 0, workspaceWrites: 0 })
}

async function expectInvoice(page: Page, number: string, customer: string) {
  await expect(section(page, "Invoices")).toHaveAttribute("aria-current", "page")
  await expect(detail(page).getByRole("heading", { name: number, exact: true })).toBeVisible()
  await expect(detail(page).getByText(customer, { exact: true })).toBeVisible()
}

test("Assistant opens the exact older invoice, even with a similar newer invoice and an incompatible filter", async ({ page }) => {
  const noSideEffects = await probe(page)
  await seed(page)
  await page.getByRole("button", { name: "Mute spoken replies" }).click()
  const before = await state(page)
  await expect(section(page, "Dashboard")).toHaveAttribute("aria-current", "page")

  // An unresolved explicit target must not even switch tabs.
  await ask(page, "Open invoice SHOP-2026-9999")
  await expect(conversation(page).getByText("Could not find invoice SHOP-2026-9999 in this shop.", { exact: true })).toBeVisible()
  await expect(section(page, "Dashboard")).toHaveAttribute("aria-current", "page")
  await expect(detail(page)).toHaveCount(0)

  await section(page, "Invoices").click()
  await expectInvoice(page, newer, "Newer lookalike buyer")
  await page.getByRole("button", { name: "Recorded sends", exact: true }).click()
  await expect(page.getByRole("button", { name: "Recorded sends", exact: true })).toHaveAttribute("aria-pressed", "true")
  await page.getByRole("textbox", { name: "Search invoices" }).fill("Newer lookalike buyer")

  await ask(page, "Open invoice " + earlier.toLowerCase())
  await expect(conversation(page).getByText("Opened invoice " + earlier + ".", { exact: true })).toBeVisible()
  await expectInvoice(page, earlier, "Older exact buyer")
  await expect(detail(page).getByRole("heading", { name: newer, exact: true })).toHaveCount(0)
  await expect(page.getByRole("region", { name: "Voice action review" })).toHaveCount(0)
  await expect.poll(() => state(page)).toEqual(before)
  noSideEffects()
})

test("Commands executes reviewed browser dictation but refuses removed and duplicate invoice targets", async ({ page }) => {
  const noSideEffects = await probe(page)
  await page.addInitScript((transcript) => {
    Object.assign(window, {
      SpeechRecognition: class {
        onresult?: (result: unknown) => void
        onend?: () => void
        start() {
          setTimeout(() => {
            this.onresult?.({ results: [Object.assign([{ transcript }], { isFinal: true })] })
            this.onend?.()
          }, 30)
        }
        abort() {}
      },
    })
  }, "Open invoice " + earlier)
  await seed(page, true)
  await expect.poll(async () => (await state(page))?.invoices.some(row => row.number === removed)).toBe(true)

  // Simulate loading an updated workspace after the saved target was removed.
  await page.evaluate(({ storage, stale }) => {
    const saved = JSON.parse(localStorage.getItem(storage)!)
    const app = saved.state as AppState
    app.invoices = app.invoices.filter(row => row.number !== stale)
    localStorage.setItem(storage, JSON.stringify(saved))
  }, { storage: key, stale: removed })
  await page.reload()
  await expect(section(page, "Dashboard")).toHaveAttribute("aria-current", "page")
  const before = await state(page)
  expect(before?.invoices.some(row => row.number === removed)).toBe(false)
  const digi = page.getByRole("region", { name: "Digi" })
  await page.getByRole("button", { name: "Mute spoken replies" }).click()
  await digi.getByRole("button", { name: "Commands", exact: true }).click()
  const mic = digi.getByRole("button", { name: "Record a shop command" })
  await expect(mic).toBeEnabled()
  await mic.click()
  await expect(digi.getByRole("textbox", { name: "Editable transcript" })).toHaveValue("Open invoice " + earlier)
  await expect(section(page, "Dashboard")).toHaveAttribute("aria-current", "page")
  await expect(detail(page)).toHaveCount(0)
  await digi.getByRole("button", { name: "Run command" }).click()
  await expect(conversation(page).getByText("Opened invoice " + earlier + ".", { exact: true })).toBeVisible()
  await expectInvoice(page, earlier, "Older exact buyer")

  await command(page, "Open invoice " + removed)
  await expect(conversation(page).getByText("Could not find invoice " + removed + " in this shop.", { exact: true })).toBeVisible()
  await expectInvoice(page, earlier, "Older exact buyer")

  await command(page, "Open invoice " + ambiguous)
  await expect(conversation(page).getByText("More than one invoice matches " + ambiguous + ".", { exact: true })).toBeVisible()
  await expectInvoice(page, earlier, "Older exact buyer")
  await expect.poll(() => state(page)).toEqual(before)
  noSideEffects()
})
