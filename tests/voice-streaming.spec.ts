import { expect, test, type Page } from "@playwright/test"

type FakeSpeech = { caption: (text: string, isFinal: boolean) => void; end: () => void }
async function mount(page: Page) {
  await page.addInitScript(() => {
    let active: {
      onresult?: (value: unknown) => void
      onend?: () => void
      interimResults?: boolean
      continuous?: boolean
    }
    Object.defineProperty(window, "SpeechRecognition", {
      value: class {
        start() { active = this as typeof active }
        stop() { active.onend?.() }
        abort() {}
      },
    })
    Object.assign(window, {
      fakeSpeech: {
        caption(text: string, isFinal: boolean) {
          if (!active?.interimResults || active.continuous !== false)
            throw Error("Expected interim captions in single-utterance mode")
          active.onresult?.({ results: [Object.assign([{ transcript: text }], { isFinal })] })
        },
        end() { active.onend?.() },
      },
    })
  })
  await page.route("**/api/digi-ai/**", route => route.fulfill({ json: { configured: false } }))
  await page.goto("/demo")
}
const caption = (page: Page, line: string, final = false) => page.evaluate(
  ([text, isFinal]) => (window as unknown as {fakeSpeech: FakeSpeech}).fakeSpeech.caption(text, isFinal),
  [line, final] as const
)
const end = (page: Page) => page.evaluate(() => (window as unknown as {fakeSpeech: FakeSpeech}).fakeSpeech.end())

test("live captions revise in place; Assistant executes only the final utterance once", async ({ page }) => {
  await mount(page)
  const digi = page.getByRole("region", { name: "Digi" })
  const log = page.getByRole("log", { name: "Conversation history" })
  const preview = digi.getByLabel("Live dictation preview")
  const nav = page.getByRole("navigation", { name: "Main" })
  await digi.getByRole("button", { name: "Record a question for Digi" }).click()
  await caption(page, "Open catalogue")
  await expect(preview).toContainText("Open catalogue")
  await expect(nav.getByRole("button", { name: /^Dashboard/ })).toHaveAttribute("aria-current", "page")
  await expect(log.getByText("Open catalogue", { exact: true })).toHaveCount(0)
  await caption(page, "Open Insights")
  await expect(preview).toContainText("Open Insights")
  await expect(preview).not.toContainText("Open catalogue")
  await caption(page, "Open Insights", true)
  await caption(page, "Open Catalogue", true)
  await end(page)
  await expect(preview).toHaveCount(0)
  await expect(log.getByText("Opened Insights.", { exact: true })).toHaveCount(1)
  await expect(nav.getByRole("button", { name: /^Insights/ })).toHaveAttribute("aria-current", "page")
})

test("Commands keeps only final dictation editable and drops unfinished words", async ({ page }) => {
  await mount(page)
  const digi = page.getByRole("region", { name: "Digi" })
  const textbox = digi.getByRole("textbox", { name: "Editable transcript" })
  const mic = digi.getByRole("button", { name: "Record a shop command" })
  const review = page.getByRole("region", { name: "Voice action review" })
  await digi.getByRole("button", { name: "Commands", exact: true }).click()
  await mic.click()
  await caption(page, "Add 9 kg Basmati Rice to order ORD-1049")
  await expect(digi.getByLabel("Live dictation preview")).toContainText("Add 9 kg")
  await end(page)
  await expect(digi.getByText(/Dictation ended before the words were final/)).toBeVisible()
  await expect(textbox).toHaveValue("")
  await expect(review).toHaveCount(0)
  await mic.click()
  await caption(page, "Add 9 kg Basmati Rice to order ORD-1049")
  await caption(page, "Add 2 kg Basmati Rice to order ORD-1049", true)
  await expect(textbox).toHaveValue("Add 2 kg Basmati Rice to order ORD-1049")
  await expect(review).toHaveCount(0)
  await digi.getByRole("button", { name: "Run command" }).click()
  await expect(review).toContainText("Add 2 kg of Basmati Rice")
})
