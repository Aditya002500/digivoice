import { expect, test } from "@playwright/test"
import { createAssistantInvoice } from "./hosted-assistant.mjs"
import type { AppState } from "../lib/digivoice/types"

test("the hosted fixture's typed Assistant path works on the current UI", async ({
  page,
}) => {
  await page.route("https://fonts.**", (route) => route.abort())
  await page.goto("/demo")
  const readSnapshot = () =>
    page.evaluate<AppState | null>(() => {
      const saved = localStorage.getItem("digivoice.public-demo.v1")
      return saved ? JSON.parse(saved).state : null
    })
  await expect.poll(async () => Boolean(await readSnapshot())).toBe(true)
  const invoice = await createAssistantInvoice(page, readSnapshot)
  await page.reload()
  await expect.poll(async () =>
    (await readSnapshot())?.invoices.filter((item) => item.orderId === invoice.orderId)
      .map((item) => item.totalPaise)
  ).toEqual([19950])
})

