import { expect, test, type Page } from "@playwright/test"
import { readFile } from "node:fs/promises"
import type { AppState } from "../lib/digivoice/types"

async function openVoiceConsole(page: Page) {
  await page.getByRole("button", { name: "Toggle voice console" }).click()
}

test("cart corrections, confirmation, PDF and Gmail draft survive reload", async ({
  page,
}) => {
  await page.goto("/")
  await openVoiceConsole(page)
  const input = page.getByRole("textbox", { name: "Editable transcript" })
  async function command(text: string) {
    await input.fill(text)
    await input.press("Enter")
  }
  const state = () =>
    page.evaluate<AppState>(
      () => JSON.parse(localStorage.getItem("digivoice.state.v1")!).state
    )
  await command("new order for Meera")
  await command("दो किलो चावल जोड़ो")
  await command("actually make it 3 kilos")
  await command("undo")
  await command("hold order")
  await command("switch to Sunita")
  await command("switch to Meera")
  let data = await state()
  const cart = data.orders.find((order) => order.id === data.activeOrderId)!
  expect([cart.customerName, cart.status, cart.items[0].quantity]).toEqual([
    "Meera",
    "ON_HOLD",
    2,
  ])
  await command("resume order")
  await command("remove rice")
  expect(
    (await state()).orders.find((o) => o.id === cart.id)?.items
  ).toHaveLength(0)
  await command("undo")
  await command("finalize order")
  await page.getByRole("dialog").getByRole("button", { name: "Not now" }).click()
  await expect(page.getByRole("region", { name: "Voice console" }).getByText("Cancelled", { exact: true })).toBeVisible()
  expect((await state()).voiceLogs[0]).toMatchObject({ raw: "finalize order", status: "CANCELLED" })
  expect((await state()).orders.find((order) => order.id === cart.id)?.status).not.toBe("READY")
  await command("finalize order")
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Mark ready" })
    .click()
  await command("generate invoice")
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Generate invoice" })
    .click()
  await command("generate invoice")
  data = await state()
  expect(data.invoices.filter((i) => i.orderId === cart.id)).toHaveLength(1)
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: "Invoices" })
    .click()
  async function download(buttonName: string) {
    const event = page.waitForEvent("download")
    await page.getByRole("button", { name: buttonName, exact: true }).click()
    const file = await event
    const contents = (await readFile((await file.path())!)).toString("latin1")
    expect(contents.slice(0, 5)).toBe("%PDF-")
    return { name: file.suggestedFilename(), contents }
  }

  const issued = data.invoices.find((invoice) => invoice.orderId === cart.id)!
  const single = await download("Download PDF")
  expect(single.name).toBe(`${issued.number}.pdf`)
  expect(single.contents).toMatch(/\/Count 1\b/)

  const bulk = await download(`Download all (${data.invoices.length})`)
  expect(bulk.name).toBe("digivoice-invoices.pdf")
  expect(bulk.contents).toMatch(new RegExp(`/Count ${data.invoices.length}\\b`))

  const search = page.getByRole("textbox", { name: "Search invoices" })
  await search.fill(issued.number)
  expect((await download("Download all (1)")).contents).toMatch(/\/Count 1\b/)
  await search.clear()

  await page
    .getByRole("textbox", { name: "Customer email" })
    .fill("meera@example.test")
  await page.getByRole("button", { name: "Review Gmail draft" }).click()
  const draft = page
    .context()
    .waitForEvent("request", (request) =>
      request.url().startsWith("https://mail.google.com/mail/?")
    )
  await page
    .context()
    .route("https://mail.google.com/**", (route) =>
      route.fulfill({ body: "Gmail compose test" })
    )
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Open Gmail" })
    .click()
  const fields = new URL((await draft).url()).searchParams
  expect(fields.get("to")).toBe("meera@example.test")
  expect(fields.get("su")).toMatch(/^Invoice .+ from /)
  expect(fields.get("body")).toContain("Invoice total:")
  expect(fields.get("body")).toContain("Basmati Rice")
  expect(
    (await state()).invoices.find((i) => i.orderId === cart.id)?.emailStatus
  ).toBe("NOT_SENT")
  await page.reload()
  await expect(input).toBeHidden()
  await openVoiceConsole(page)
  await expect(input).toBeVisible()
  expect(
    (await state()).orders.find((order) => order.id === cart.id)?.status
  ).toBe("FINALIZED")
})

for (const width of [390, 850, 1440]) {
  test(`all sections scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 })
    await page.goto("/")
    for (const name of [
      "Dashboard",
      "Counter",
      "Order queue",
      "Catalogue",
      "Invoices",
      "Insights",
      "Settings",
    ]) {
      if (width < 1024) {
        await page.getByRole("button", { name: "More", exact: true }).click()
        await page
          .getByRole("dialog", { name: "All sections" })
          .getByRole("button", { name, exact: true })
          .click()
      } else {
        await page
          .getByRole("navigation", { name: "Main" })
          .getByRole("button", { name: new RegExp("^" + name) })
          .click()
      }
      const scroll = await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight)
        return {
          width: document.documentElement.scrollWidth,
          bottom: scrollY + innerHeight,
          height: document.documentElement.scrollHeight,
        }
      })
      expect(scroll.width).toBeLessThanOrEqual(width)
      expect(scroll.bottom).toBeGreaterThanOrEqual(scroll.height - 2)
    }
  })
}

test("microphone transcript can be corrected before running a command", async ({
  page,
}) => {
  await page.addInitScript(() => {
    // Feed a real MediaRecorder a generated signal, then stand in for the model worker.
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => {
        const context = new AudioContext()
        const source = context.createOscillator()
        const audio = context.createMediaStreamDestination()
        source.connect(audio)
        source.start()
        await context.resume()
        return audio.stream
      },
    })
    Object.defineProperty(window, "Worker", {
      value: class {
        onmessage?: (event: { data: { kind: string; text: string } }) => void
        postMessage() {
          this.onmessage?.({
            data: { kind: "complete", text: "new order for Mira" },
          })
        }
        terminate() {}
      },
    })
  })
  await page.goto("/")
  await openVoiceConsole(page)
  await page.getByRole("button", { name: "Start microphone" }).click()
  const stop = page.getByRole("button", { name: "Stop and transcribe" })
  await expect(stop).toBeVisible()
  await page.waitForTimeout(1150)
  await expect(stop).toBeVisible()
  await stop.click()
  const input = page.getByRole("textbox", { name: "Editable transcript" })
  await expect(input).toHaveValue("new order for Mira")
  await input.fill("new order for Meera")
  await input.press("Enter")
  const log = await page.evaluate(
    () =>
      JSON.parse(localStorage.getItem("digivoice.state.v1")!).state.voiceLogs[0]
  )
  expect(log.raw).toBe("new order for Mira")
  expect(log.edited).toBe("new order for Meera")
})

test("ambiguous products and missing prices leave the cart unchanged", async ({
  page,
}) => {
  await page.goto("/")
  await openVoiceConsole(page)
  const input = page.getByRole("textbox", { name: "Editable transcript" })
  const state = () =>
    page.evaluate<AppState>(
      () => JSON.parse(localStorage.getItem("digivoice.state.v1")!).state
    )
  for (const command of ["add 1 packet amul", "add 2 kg quinoa"]) {
    await input.fill(command)
    await input.press("Enter")
    expect((await state()).voiceLogs[0].status).toBe("CLARIFICATION")
  }
  await input.fill("new product quinoa at 120 per kg")
  await input.press("Enter")
  expect((await state()).products[0]).toMatchObject({
    name: "quinoa",
    unit: "kg",
    pricePaise: 12000,
    pendingVerification: true,
  })
})

test("dashboard task island retains its hit target through rapid hovering", async ({
  page,
}) => {
  await page.goto("/")
  const pill = page.getByRole("button", { name: /tasks?, show all/ })
  await pill.scrollIntoViewIfNeeded()
  const bounds = await pill.boundingBox()
  if (!bounds) throw Error("Task island is missing")
  const at = { x: bounds.x + 10, y: bounds.y + 10 }
  const list = page.getByRole("list", { name: "Tasks", exact: true })
  for (let i = 0; i < 4; i++) {
    await page.mouse.move(at.x, at.y)
    await expect(list).toBeVisible()
    await page.mouse.move(1, 1)
  }
  await expect(pill).toBeVisible()
  await page.mouse.move(at.x, at.y)
  await page.waitForTimeout(550)
  await expect(list).toBeVisible()
  await page.mouse.move(1, 1)
  await expect(pill).toBeVisible()
  const after = await pill.boundingBox()
  expect(Math.abs(after!.y - bounds.y)).toBeLessThan(2)
})

test("public demo credentials open a writable sample shop without a hosted session", async ({
  page,
}) => {
  await page.goto("/login")
  await page.getByLabel("Email", { exact: true }).fill("demo@digivoice.example")
  await page.getByLabel("Password", { exact: true }).fill("wrong password")
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("status")).toContainText(
    "Enter the demo password"
  )
  await page.getByLabel("Password", { exact: true }).fill("DigiVoiceDemo2026!")
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page).toHaveURL(/\/demo$/)
  await expect(
    page.getByText("Sample records and changes stay in this browser.", {
      exact: false,
    })
  ).toBeVisible()
  await openVoiceConsole(page)
  const input = page.getByRole("textbox", { name: "Editable transcript" })
  await input.fill("new order for Demo Buyer")
  await input.press("Enter")
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.parse(
          localStorage.getItem("digivoice.public-demo.v1") ?? "{}"
        ).state?.orders.some(
          (order: { customerName: string }) =>
            order.customerName === "Demo Buyer"
        )
      )
    )
    .toBe(true)
  expect(
    await page.evaluate(() => localStorage.getItem("digivoice.state.v1"))
  ).toBeNull()
  expect((await page.request.get("/api/workspace")).ok()).toBe(false)
})

test("one-click test user opens the demo and first visits default to light", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" })
  await page.goto("/login")
  await expect(page.locator("html")).toHaveClass(/\blight\b/)
  await page.getByRole("button", { name: "Sign in with test user" }).click()
  await expect(page).toHaveURL(/\/demo$/)
  await expect(
    page.getByText("Sample records and changes stay in this browser.", {
      exact: false,
    })
  ).toBeVisible()
  expect((await page.request.get("/api/workspace")).ok()).toBe(false)
})

test("a denied microphone keeps keyboard dictation available", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => {
        throw new DOMException("Permission denied", "NotAllowedError")
      },
    })
  })
  await page.goto("/")
  await openVoiceConsole(page)
  await page.getByRole("button", { name: "Start microphone" }).click()
  await expect(page.getByText(/Microphone permission was denied/)).toBeVisible()
  await page.getByRole("button", { name: "Use keyboard dictation" }).click()
  await expect(
    page.getByRole("textbox", { name: "Editable transcript" })
  ).toBeFocused()
})
