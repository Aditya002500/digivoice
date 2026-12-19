import { expect, test } from "@playwright/test"

test("Assistant and Commands read only the exact order delivery stage", async ({ page }) => {
  const writes: string[] = []
  await page.route("**/api/digi-ai/**", route => {
    if (route.request().method() !== "GET") writes.push(route.request().url())
    return route.fulfill({ json: { configured: false } })
  })
  await page.goto("/demo")
  const key = "digivoice.public-demo.v1"
  await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? "null")?.state?.orders?.length ?? 0, key)).toBeGreaterThan(0)
  await page.evaluate(key => {
    const saved = JSON.parse(localStorage.getItem(key)!)
    saved.state.orders[0].delivery = "Delivered"
    const target = saved.state.orders.find((entry: { code: string }) => entry.code === "ORD-1049")
    target.delivery = "Dispatched"
    localStorage.setItem(key, JSON.stringify(saved))
  }, key)
  await page.reload()
  const digi = page.getByRole("region", { name: "Digi" })
  const history = page.getByRole("log", { name: "Conversation history" })
  const orders = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!).state.orders, key)
  const before = await orders()
  const assistant = digi.getByPlaceholder("Ask Digi — sales, stock, bills or commands")
  await assistant.fill("Check delivery status for order ORD-1049")
  await assistant.press("Enter")
  await expect(history.getByText(/ORD-1049 · Recorded delivery stage: Dispatched/)).toBeVisible()
  await digi.getByRole("button", { name: "Commands", exact: true }).click()
  const input = digi.getByRole("textbox", { name: "Editable transcript" })
  const run = digi.getByRole("button", { name: "Run command" })
  await input.fill("Delivery status for order ORD-9999")
  await run.click()
  await expect(history.getByText(/No order ORD-9999 was found/)).toBeVisible()
  await input.fill("Delivery status for order ORD-1049 and ORD-1048")
  await run.click()
  await expect(history.getByText(/Give one full order number/)).toBeVisible()
  await input.fill("Delivery status ORD-1049")
  await run.click()
  await expect(history.getByText(/ORD-1049 · Recorded delivery stage: Dispatched/).last()).toBeVisible()
  await expect(page.getByRole("region", { name: "Voice action review" })).toHaveCount(0)
  expect(await orders()).toEqual(before)
  expect(writes).toEqual([])
})
