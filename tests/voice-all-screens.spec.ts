import { expect, test, type Page } from "@playwright/test"

type Harness = Window & { auditPhrase: string }
async function speak(page: Page, phrase: string) {
  await page.evaluate(value => { (window as unknown as Harness).auditPhrase = value }, phrase)
  await page.getByRole("button", { name: "Record a question for Digi" }).click()
}

test("live-recognition final results reach all eight screens and Go back without editing the shop", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "SpeechRecognition", {
      value: class {
        onresult?: (event: unknown) => void
        onend?: () => void
        start() {
          const transcript = (window as unknown as Harness).auditPhrase
          setTimeout(() => {
            this.onresult?.({ results: [Object.assign([{ transcript }], { isFinal: true })] })
            this.onend?.()
          }, 25)
        }
        abort() {}
      },
    })
  })
  const writes: string[] = []
  await page.route("**/api/digi-ai/**", route => {
    if (route.request().method() !== "GET") writes.push(route.request().url())
    return route.fulfill({ json: { configured: false } })
  })
  await page.goto("/demo")
  const microphone = page.getByRole("button", { name: "Record a question for Digi" })
  await expect(microphone).toBeVisible()
  const snapshot = () => page.evaluate(() => JSON.parse(localStorage.getItem("digivoice.public-demo.v1") ?? "null")?.state)
  await expect.poll(snapshot).toBeTruthy()
  const start = await snapshot()
  for (const [phrase, view] of [
    ["Go to billing counter", "counter"], ["Open order queue", "queue"],
    ["Switch to inventory tab", "catalogue"], ["Customer 360 kholo", "customers"],
    ["Show invoice register", "invoices"], ["रिपोर्ट खोलो", "insights"],
    ["Hey Digi, open settings please.", "settings"], ["Open dashboard", "dashboard"],
    ["Go back", "settings"],
  ]) {
    await expect(microphone).toBeEnabled()
    await speak(page, phrase)
    await expect(page.locator(`[data-voice-view="${view}"]`), phrase).toBeVisible()
  }
  expect(await snapshot()).toEqual(start)
  expect(writes).toEqual([])
})
