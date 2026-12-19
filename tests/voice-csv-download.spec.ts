import { readFile } from "node:fs/promises"
import { expect, test, type Download, type Page } from "@playwright/test"
import type { AppState, Order } from "../lib/digivoice/types"

const storage = "digivoice.public-demo.v1"
const inventory = "Download inventory CSV"
const datedSales = "Download sales CSV for today"
const needsDate = "Download sales CSV"
const formulaName = '  =1+2, "CSV Fixture"'
const customerCanary = "Customer-PRIVATE-canary"
const supplierCanary = "Supplier-PRIVATE-canary"
const productCost = 9876543
const exactDate = "2026-12-17"

const workspace = (page: Page) =>
  page.evaluate<AppState | null, string>((key) =>
    JSON.parse(localStorage.getItem(key) ?? "null")?.state ?? null, storage)
const digi = (page: Page) => page.getByRole("region", { name: "Digi" })
const review = (page: Page) => page.getByRole("region", { name: "Voice action review" })

async function ask(page: Page, request: string) {
  const input = digi(page).getByPlaceholder("Ask Digi — sales, stock, bills or commands")
  await input.fill(request)
  await input.press("Enter")
}

async function seed(page: Page) {
  const observed = { downloads: 0, posts: [] as string[] }
  page.on("download", () => observed.downloads++)
  page.on("request", req => {
    const path = new URL(req.url()).pathname
    if ((path.startsWith("/api/digi-ai/") && req.method() === "POST") ||
        (path === "/api/workspace" && req.method() === "PUT")) observed.posts.push(path)
  })
  await page.route("**/api/digi-ai/**", route =>
    route.fulfill({ json: { configured: !new URL(route.request().url()).pathname.endsWith("/transcribe") } })
  )
  // In UTC this is Dec 16, but India has just entered Dec 17.
  await page.clock.setFixedTime(new Date("2026-12-16T18:40:00.000Z"))
  await page.goto("/demo")
  await expect.poll(async () => (await workspace(page))?.products.length).toBeGreaterThan(0)
  await page.evaluate(({ key, title, customer, supplier, price }) => {
    const stored = JSON.parse(localStorage.getItem(key)!)
    const app = stored.state as AppState
    const product = app.products[0]
    app.products = [
      { ...product, id: "catalogue-csv-001", name: title, category: "CSV Fixtures",
        aliases: ["Internal-PRIVATE-alias"], active: true, stock: 2.5, unit: "kg", stockUnit: "kg",
        pricePaise: 12345, costPaise: price, supplier, barcode: "Private-Barcode-999",
        batches: [], minimumStock: 4, reorderLevel: 8 },
      { ...product, id: "csv-inactive", name: "CSV inactive product", active: false },
      { ...product, id: "catalogue-csv-002", name: "Épice épuisée", active: true,
        pricePaise: 495, unit: "piece", stock: 0, stockUnit: "piece", batches: [] },
    ]
    const template = app.orders[0]
    function order(id: string, at: string, amount: number, status: Order["status"] = "FINALIZED"): Order {
      return {
        ...template, id, code: "ORD-" + id, customerName: customer,
        customerEmail: "dont-export@example.test", customerPhone: "9900010042", notes: "Order-PRIVATE-note",
        invoiceId: undefined, createdAt: at, updatedAt: at, finalizedAt: status === "FINALIZED" ? at : undefined,
        status, items: [], history: [], redoHistory: [],
        subtotalPaise: amount, discountPaise: 0, taxPaise: 0, totalPaise: amount,
      }
    }
    app.orders = [
      order("edge-before-ist-midnight", "2026-12-16T18:29:59.000Z", 56700),
      order("edge-at-ist-midnight", "2026-12-16T18:30:00.000Z", 8732),
      order("earlier-this-ist-day", "2026-12-16T18:35:00.000Z", 14668),
      order("future-not-a-sale-yet", "2026-12-16T18:41:00.000Z", 77700),
      order("open-not-a-sale", "2026-12-16T18:39:00.000Z", 99900, "DRAFT"),
    ]
    app.activeOrderId = "open-not-a-sale"
    app.invoices = []
    app.payments = []
    app.customers = []
    app.expenses = []
    localStorage.setItem(key, JSON.stringify(stored))
  }, { key: storage, title: formulaName, customer: customerCanary, supplier: supplierCanary, price: productCost })
  await page.reload()
  await expect(digi(page)).toBeVisible()
  await expect.poll(async () => (await workspace(page))?.products[0]?.name).toBe(formulaName)
  return observed
}

async function bytes(download: Download) {
  expect(await download.failure()).toBeNull()
  const path = await download.path()
  expect(path).toBeTruthy()
  const data = await readFile(path!)
  expect(data.length).toBeGreaterThan(0)
  const utf8 = data.toString("utf8")
  expect(Buffer.from(utf8, "utf8")).toEqual(data)
  expect(utf8.startsWith("\uFEFF")).toBe(false)
  expect(utf8).toContain("\r\n")
  expect(utf8.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/)
  return utf8.replace(/\r\n/g, "\n").trimEnd()
}

// Parse real rows; split(",") would miss CSV escaping and allow shifted columns.
function readCsv(value: string) {
  return value.split("\n").map((line) => {
    const cells: string[] = []
    let current = ""
    let quoted = false
    for (let i = 0; i < line.length; i++) {
      const char = line[i]
      if (char === '"') {
        if (quoted && line[i + 1] === '"') {
          current += '"'
          i++
        } else {
          quoted = !quoted
        }
      } else if (char === "," && !quoted) {
        cells.push(current)
        current = ""
      } else {
        current += char
      }
    }
    expect(quoted).toBe(false)
    cells.push(current)
    return cells
  })
}

async function confirm(page: Page) {
  const event = page.waitForEvent("download")
  await review(page).getByRole("button", { name: "Confirm plan" }).click()
  return event
}

test("Assistant downloads only the reviewed inventory CSV, with safe spreadsheet bytes", async ({ page }) => {
  const observed = await seed(page)
  const before = await workspace(page)
  await ask(page, inventory)
  await expect(review(page)).toContainText(/Inventory CSV/i)
  expect(observed.downloads).toBe(0)
  await review(page).getByRole("button", { name: "Cancel plan" }).click()
  await expect(review(page)).toHaveCount(0)
  expect(observed.downloads).toBe(0)

  await ask(page, inventory)
  await expect(review(page)).toContainText(/Inventory CSV/i)
  expect(observed.downloads).toBe(0)
  const result = await confirm(page)
  expect(result.suggestedFilename()).toBe("inventory.csv")
  const body = await bytes(result)
  const [header, ...rows] = readCsv(body)
  expect(header).toEqual(["product_id", "name", "unit", "price_paise", "stock", "stock_unit"])
  expect(rows).toHaveLength(2)
  expect(rows).toEqual(expect.arrayContaining([
    ["catalogue-csv-001", "'" + formulaName, "kg", "12345", "2.5", "kg"],
    ["catalogue-csv-002", "Épice épuisée", "piece", "495", "0", "piece"],
  ]))
  expect(body).toContain(`"'  =1+2, ""CSV Fixture"""`)
  expect(body).not.toMatch(/CSV inactive product|Private-Barcode-999|9876543|98765\.43/)
  for (const privateField of [customerCanary, supplierCanary, "Internal-PRIVATE-alias"]) expect(body).not.toContain(privateField)
  await expect(digi(page).getByRole("log", { name: "Conversation history" }).getByText(/CSV download requested/i)).toBeVisible()
  expect(observed.downloads).toBe(1)
  expect(observed.posts).toEqual([])
  await expect.poll(() => workspace(page)).toEqual(before)
})

test("Commands reviews dictated sales CSV and downloads one IST day of aggregate sales only", async ({ page }) => {
  await page.addInitScript((transcript) => {
    Object.assign(window, {
      SpeechRecognition: class {
        onresult?: (event: unknown) => void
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
  }, datedSales)
  const observed = await seed(page)
  const before = await workspace(page)
  await page.getByRole("button", { name: "Mute spoken replies" }).click()
  await digi(page).getByRole("button", { name: "Commands", exact: true }).click()
  const draft = digi(page).getByRole("textbox", { name: "Editable transcript" })
  const run = digi(page).getByRole("button", { name: "Run command" })
  await draft.fill(needsDate)
  await run.click()
  await expect(digi(page).getByRole("log", { name: "Conversation history" }).getByText(/Choose a sales period/i)).toBeVisible()
  await expect(review(page)).toHaveCount(0)
  expect(observed.downloads).toBe(0)

  const mic = digi(page).getByRole("button", { name: "Record a shop command" })
  await expect(mic).toBeEnabled()
  await mic.click()
  await expect(draft).toHaveValue(datedSales)
  await expect(review(page)).toHaveCount(0)
  expect(observed.downloads).toBe(0)
  await run.click()
  await expect(review(page)).toContainText(/Sales CSV/i)
  expect(observed.downloads).toBe(0)

  const result = await confirm(page)
  expect(result.suggestedFilename()).toBe("sales-today.csv")
  const body = await bytes(result)
  const [header, row, ...extra] = readCsv(body)
  expect(extra).toHaveLength(0)
  expect(header).toEqual(["period", "as_of_ist_date", "bill_count", "billed_total_paise"])
  expect(row).toEqual(["today", exactDate, "2", "23400"])
  expect(body).not.toMatch(/Order-PRIVATE-note|dont-export@example\.test|9900010042|ORD-/)
  for (const privateField of [customerCanary, supplierCanary, formulaName]) expect(body).not.toContain(privateField)
  await expect(digi(page).getByRole("log", { name: "Conversation history" }).getByText(/CSV download requested/i)).toBeVisible()
  expect(observed.downloads).toBe(1)
  expect(observed.posts).toEqual([])
  await expect.poll(() => workspace(page)).toEqual(before)
})

test("a sales review cannot roll over to a different India-time day at confirmation", async ({ page }) => {
  const observed = await seed(page)
  const before = await workspace(page)
  await page.clock.setFixedTime(new Date("2026-12-17T18:29:50.000Z"))
  await ask(page, datedSales)
  await expect(review(page)).toContainText("2026-12-17")
  await page.clock.setFixedTime(new Date("2026-12-17T18:30:01.000Z"))
  await review(page).getByRole("button", { name: "Confirm plan" }).click()
  await expect(digi(page).getByRole("log", { name: "Conversation history" }).getByText(/report date changed/i)).toBeVisible()
  await expect(review(page)).toHaveCount(0)
  expect(observed.downloads).toBe(0)
  expect(observed.posts).toEqual([])
  await expect.poll(() => workspace(page)).toEqual(before)
})
