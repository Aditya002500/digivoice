import { expect, test, type Page } from "@playwright/test"
import type { AppState } from "../lib/digivoice/types"

const storage = "digivoice.public-demo.v1"
const read = (page: Page) =>
  page.evaluate<AppState, string>((key) => JSON.parse(localStorage.getItem(key)!)?.state, storage)

async function enablePlannerProbe(page: Page) {
  let posts = 0
  await page.route("**/api/digi-ai/plan", route => {
    if (route.request().method() === "POST") {
      posts++
      return route.fulfill({ status: 503, json: { error: "Unexpected model planner call" } })
    }
    return route.fulfill({ json: { configured: true } })
  })
  return () => posts
}

async function ask(page: Page, command: string) {
  const input = page.getByPlaceholder("Ask Digi — sales, stock, bills or commands")
  await input.fill(command)
  await input.press("Enter")
}

test("Assistant reads exact invoice ledger amounts without bypassing an active review", async ({ page }) => {
  const plannerPosts = await enablePlannerProbe(page)
  await page.goto("/demo")
  await expect.poll(async () => (await read(page))?.invoices?.length).toBeGreaterThan(1)
  const before = await read(page)
  const bill = before.invoices.at(-1)!
  await ask(page, "Download invoice " + bill.number + " as PDF")
  const review = page.getByRole("region", { name: "Voice action review" })
  await expect(review).toContainText(bill.number)
  await ask(page, "Invoice status " + bill.number)
  await expect(page.getByText("Say confirm or cancel for the displayed plan.", { exact: true })).toBeVisible()
  await expect(review).toBeVisible()
  await review.getByRole("button", { name: "Cancel plan" }).click()
  await expect(review).toHaveCount(0)

  await ask(page, "Invoice status " + bill.number)
  await expect(page.getByText(new RegExp("Invoice " + bill.number + ".*Issued total.*payments recorded.*outstanding"))).toBeVisible()
  await ask(page, "Find invoice number " + bill.number.slice(-4))
  await expect(page.getByText(/Give one full invoice number/)).toBeVisible()
  expect(plannerPosts()).toBe(0)
  await expect.poll(() => read(page)).toEqual(before)
})

test("Assistant and Commands use local IST expense periods with no model call", async ({ page }) => {
  const plannerPosts = await enablePlannerProbe(page)
  await page.clock.setFixedTime(new Date("2026-12-16T18:40:00Z"))
  await page.goto("/demo")
  await expect.poll(async () => (await read(page))?.invoices?.length).toBeGreaterThan(0)
  await page.evaluate((key) => {
    const workspace = JSON.parse(localStorage.getItem(key)!)
    workspace.state.expenses = [
      { id: "expense-today", description: "Today fixture", amountPaise: 12500, at: "2026-12-16T18:35:00Z" },
      { id: "expense-yesterday", description: "Yesterday fixture", amountPaise: 7500, at: "2026-12-16T18:25:00Z" },
      { id: "expense-last-month", description: "November fixture", amountPaise: 99900, at: "2026-11-30T18:25:00Z" },
    ]
    localStorage.setItem(key, JSON.stringify(workspace))
  }, storage)
  await page.reload()
  await expect.poll(async () => (await read(page))?.expenses?.length).toBe(3)
  await ask(page, "Show monthly expenses")
  await expect(page.getByText(/This month: recorded expenses total ₹200/)).toBeVisible()

  await page.getByRole("button", { name: "Commands", exact: true }).click()
  await page.getByLabel("Editable transcript").fill("Show yesterday's expenses")
  await page.getByRole("button", { name: "Run command" }).click()
  await expect(page.getByText(/Yesterday: recorded expenses total ₹75/)).toBeVisible()
  expect(plannerPosts()).toBe(0)
  await expect.poll(async () => (await read(page)).expenses?.length).toBe(3)
})

test("customer report refuses namesakes and selects only the full-phone invoice", async ({ page }) => {
  const plannerPosts = await enablePlannerProbe(page)
  await page.goto("/demo")
  await expect.poll(async () => (await read(page))?.invoices?.length).toBeGreaterThan(0)
  await page.evaluate((key) => {
    const workspace = JSON.parse(localStorage.getItem(key)!)
    const state = workspace.state as AppState
    const template = state.invoices[0]
    const first = {
      ...template, id: "fixture-invoice-a", orderId: "fixture-order-a", number: "INV-CUSTOMER-111",
      customerName: "Test Customer", customerPhone: "9100010042",
      subtotalPaise: 30000, discountPaise: 0, taxPaise: 0, totalPaise: 30000,
    }
    const second = {
      ...first, id: "fixture-invoice-b", orderId: "fixture-order-b", number: "INV-CUSTOMER-222",
      customerPhone: "9200010042", subtotalPaise: 72000, totalPaise: 72000,
    }
    state.invoices = [first, second]
    state.payments = [{
      ...state.payments[0], id: "fixture-payment-b", invoiceId: second.id, customerName: second.customerName,
      customerPhone: second.customerPhone, amountPaise: 12000,
    }]
    state.orders = []
    state.customers = []
    localStorage.setItem(key, JSON.stringify(workspace))
  }, storage)
  await page.reload()
  await expect.poll(async () => (await read(page))?.invoices?.[0]?.number).toBe("INV-CUSTOMER-111")
  const before = await read(page)

  const conversation = page.getByRole("log", { name: "Conversation history" })
  await ask(page, "Show purchase history for Test Customer")
  await expect(conversation.getByText(/more than one customer/)).toBeVisible()
  await expect(conversation.getByText(/INV-CUSTOMER-111|INV-CUSTOMER-222/)).toHaveCount(0)

  await ask(page, "Show purchase history for Test Customer with phone +91 92000 10042")
  await expect(conversation.getByText(/INV-CUSTOMER-222.*₹720.*₹600.*due/)).toBeVisible()
  await expect(conversation.getByText(/INV-CUSTOMER-111/)).toHaveCount(0)

  await ask(page, "Show dues for Test Customer with phone 9300010000")
  await expect(conversation.getByText(/could not match those customer details/)).toBeVisible()
  expect(plannerPosts()).toBe(0)
  await expect.poll(() => read(page)).toEqual(before)
})
