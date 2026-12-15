import { expect } from "@playwright/test"
import assert from "node:assert/strict"

/**
 * Exercise the same typed Assistant and confirmation flow against either a
 * browser-local demo state reader or the real authenticated workspace API.
 */
export async function createAssistantInvoice(page, readSnapshot) {
  const input = page.getByPlaceholder("Ask Digi — sales, stock, bills or commands")
  const mic = page.getByRole("button", { name: "Record a question for Digi" })
  const dialog = page.getByRole("dialog")
  const before = await readSnapshot()
  const originalOrderIds = new Set(before?.orders.map((item) => item.id) ?? [])
  const submit = async (command) => {
    await expect(mic).toBeEnabled()
    await input.fill(command)
    await input.press("Enter")
  }
  const newActiveOrder = async () => {
    const snapshot = await readSnapshot()
    return snapshot?.orders.find(
      (item) =>
        item.id === snapshot.activeOrderId &&
        item.customerName === "Meera" &&
        !originalOrderIds.has(item.id)
    )
  }

  await submit("new order for Meera")
  await expect.poll(async () => (await newActiveOrder())?.customerName).toBe("Meera")
  const { id } = await newActiveOrder()
  const order = async () => (await readSnapshot())?.orders.find((item) => item.id === id)
  const invoices = async () =>
    (await readSnapshot())?.invoices.filter((item) => item.orderId === id) ?? []

  // A newly created shared shop has zero opening stock, unlike the demo.
  // Give the same reviewed inventory action both paths and assert its commit.
  const riceStock = async () =>
    (await readSnapshot())?.products.find((p) => p.id === "p-basmati")?.stock
  const initialStock = await riceStock()
  assert.equal(typeof initialStock, "number")
  await submit("Add 2 kg rice to inventory")
  const confirmStock = page.getByRole("button", { name: "Confirm shop action" })
  await expect(confirmStock).toBeVisible()
  assert.equal(await riceStock(), initialStock)
  await confirmStock.click()
  await expect.poll(riceStock).toBe(initialStock + 2)
  await expect(confirmStock).toBeHidden()

  await submit("add 2 kg rice")
  await expect.poll(async () => (await order())?.items.map((item) => item.quantity))
    .toEqual([2])
  const previousStatus = (await order())?.status
  assert.ok(previousStatus && previousStatus !== "READY")
  await submit("finalize order")
  const markReady = dialog.getByRole("button", { name: "Mark ready", exact: true })
  await expect(markReady).toBeVisible()
  assert.equal((await order())?.status, previousStatus)
  await markReady.click()
  await expect.poll(async () => (await order())?.status).toBe("READY")
  await expect(dialog).toBeHidden()

  await submit("generate invoice")
  const generate = dialog.getByRole("button", {
    name: "Generate invoice",
    exact: true,
  })
  await expect(generate).toBeVisible()
  assert.equal((await invoices()).length, 0)
  await generate.click()
  await expect.poll(async () => (await invoices()).length).toBe(1)
  const [invoice] = await invoices()
  assert.equal(invoice.totalPaise, 19950)
  return invoice
}

