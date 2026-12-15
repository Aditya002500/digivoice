import {
  reviewedShopSettingsPatch,
  shopSettingsFields,
} from "../components/digivoice/views/settings"
import test from "node:test"
import assert from "node:assert/strict"
import {
  browserVoicePreferenceKey,
  localPlan,
  readBrowserVoicePreferences,
  saveBrowserVoicePreferences,
} from "../lib/digi-ai/voice-routing"
import { operation, planSchema, readOnly } from "../lib/digi-ai/voice-tools"
import { preparePlan } from "../lib/digi-ai/voice-executor"
import { createSeedState } from "../lib/digivoice/seed"

test("English, Hindi, and Hinglish navigation targets only actual panels", () => {
  const cases = [
    ["Hey Digi, go to dashboard", "dashboard"],
    ["Counter kholo", "counter"],
    ["ऑर्डर क्यू खोलो", "queue"],
    ["Show inventory", "catalogue"],
    ["Open customer history", "customers"],
    ["बिल की सूची दिखाओ", "invoices"],
    ["Take me to business reports", "insights"],
    ["सेटिंग्स पर जाओ", "settings"],
  ]
  for (const [text, view] of cases)
    assert.deepEqual(localPlan(text), [{ tool: "navigate", view }])
  assert.deepEqual(localPlan("Go back"), [{ tool: "navigate_back" }])
  assert.deepEqual(localPlan("पीछे जाओ"), [{ tool: "navigate_back" }])
  assert.deepEqual(localPlan("Open the assistant"), [
    { tool: "open_voice_panel", mode: "assistant" },
  ])
  assert.deepEqual(localPlan("Switch to commands"), [
    { tool: "open_voice_panel", mode: "commands" },
  ])
  for (const text of [
    "Show today's pending orders",
    "Show Mina's customer history",
    "Add 5 kg rice to inventory",
    "Open settings and add a product",
    "Open https://example.org",
    "Open the add-product form",
  ])
    assert.equal(localPlan(text), null, text)
  assert.equal(
    operation.safeParse({ tool: "navigate", view: "https://example.org" })
      .success,
    false
  )
})

test("browser-only theme and voice replies preflight with zero shop mutations", () => {
  const checks = [
    ["Switch to dark mode", { tool: "set_theme", theme: "dark" }],
    ["Enable light mode", { tool: "set_theme", theme: "light" }],
    ["Follow system theme", { tool: "set_theme", theme: "system" }],
    ["डार्क मोड चालू करो", { tool: "set_theme", theme: "dark" }],
    ["Disable spoken responses", { tool: "voice_preferences", spoken: false }],
    ["Voice replies on karo", { tool: "voice_preferences", spoken: true }],
    [
      "Change assistant language to Hindi",
      { tool: "voice_preferences", language: "hi" },
    ],
    ["Speak in English", { tool: "voice_preferences", language: "en" }],
    ["Reply in Hinglish", { tool: "voice_preferences", language: "auto" }],
    ["असिस्टेंट की भाषा हिंदी करो", { tool: "voice_preferences", language: "hi" }],
  ] as const
  const base = createSeedState()
  for (const [input, effect] of checks) {
    const steps = planSchema.parse(localPlan(input))
    assert.deepEqual(steps, [effect], input)
    assert.equal(steps.every(readOnly), true)
    const preview = preparePlan(base, steps)
    assert.strictEqual(preview.state, base)
    assert.deepEqual(preview.effects, [effect])
  }
  assert.equal(
    planSchema.safeParse([{ tool: "voice_preferences", language: "xxx" }])
      .success,
    false
  )
  assert.throws(
    () => preparePlan(base, [{ tool: "voice_preferences" }]),
    /Which voice preference/
  )
})

test("voice preferences persist only in the chosen browser and shop scope", () => {
  const map = new Map<string, string>()
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
  }
  assert.deepEqual(
    saveBrowserVoicePreferences(storage, "owner-a", { spoken: false }),
    { spoken: false, language: "auto" }
  )
  assert.deepEqual(
    saveBrowserVoicePreferences(storage, "owner-a", { language: "hi" }),
    { spoken: false, language: "hi" }
  )
  assert.deepEqual(readBrowserVoicePreferences(storage, "owner-a"), {
    spoken: false,
    language: "hi",
  })
  assert.deepEqual(readBrowserVoicePreferences(storage, "owner-b"), {
    spoken: true,
    language: "auto",
  })
  assert.deepEqual(readBrowserVoicePreferences(storage, ""), {
    spoken: true,
    language: "auto",
  })
  assert.throws(() =>
    saveBrowserVoicePreferences(storage, "", { spoken: false })
  )
  const blocked = { ...storage, setItem: () => undefined }
  assert.throws(
    () => saveBrowserVoicePreferences(blocked, "owner-a", { spoken: true }),
    /could not be saved/
  )
  assert.deepEqual(readBrowserVoicePreferences(storage, "owner-a"), {
    spoken: false,
    language: "hi",
  })
  storage.setItem(
    browserVoicePreferenceKey("owner-b"),
    '{"spoken":"yes","language":"wrong"}'
  )
  assert.deepEqual(readBrowserVoicePreferences(storage, "owner-b"), {
    spoken: true,
    language: "auto",
  })
})

test("confirmed shop setting proposals edit only the named settings and display values", () => {
  const base = createSeedState()
  const before = structuredClone(base)
  const phrases = [
    "Set my name to Kaushalendra",
    "Dukaan ka naam Digi Bazaar rakho",
    "Update shop address to 42 MG Road, Bengaluru",
    "Set shop phone number to +91 98765 43210",
    "Set shop email to hello@example.org",
    "Set GST percentage to १८ percent",
    "Set GSTIN to 29abcde1234f1z5",
    "Set invoice prefix to dv",
    "Set UPI ID to digibazaar@bank",
    "Set maximum active cart limit to five",
  ]
  const steps = planSchema.parse(
    phrases.flatMap((text) => localPlan(text) ?? [])
  )
  assert.equal(steps.length, phrases.length)
  assert.equal(
    steps.some(readOnly),
    false,
    "shop settings must use confirmation"
  )
  const planned = preparePlan(base, steps)
  assert.equal(planned.state.shop.ownerName, "Kaushalendra")
  assert.equal(planned.state.shop.name, "Digi Bazaar")
  assert.equal(planned.state.shop.address, "42 MG Road, Bengaluru")
  assert.equal(planned.state.shop.phone, "+91 98765 43210")
  assert.equal(planned.state.shop.email, "hello@example.org")
  assert.equal(planned.state.shop.taxPercent, 18)
  assert.equal(planned.state.shop.gstin, "29ABCDE1234F1Z5")
  assert.equal(planned.state.shop.invoicePrefix, "DV")
  assert.equal(planned.state.shop.upiId, "digibazaar@bank")
  assert.equal(planned.state.shop.maxActiveCarts, 5)
  assert.match(planned.results[0], /Owner name: Kaushalendra/)
  assert.deepEqual(base, before, "preflight must not write before confirmation")
})

test("ambiguous, missing, and malformed settings do not become writes", () => {
  for (const text of [
    "Change the name to Riya",
    "Change phone number to 1234567890",
    "Change shop address",
    "Set invoice prefix to aaa-too-long",
    "Set UPI ID to an-email",
    "Set GST percentage to negative 10",
    "Set active cart limit to 0",
    "Set shop email to notmail",
    "Change assistant language",
  ])
    assert.equal(localPlan(text)?.[0]?.tool, "clarify", text)
  assert.deepEqual(localPlan("Change phone number to 1234567890", "settings"), [
    { tool: "shop_settings", phone: "1234567890" },
  ])
  for (const text of [
    "Rename product rice to basmati",
    "Change customer name to Riya",
    "Rename this cart to Amit",
  ])
    assert.equal(localPlan(text), null, text)
  assert.throws(() =>
    preparePlan(createSeedState(), [
      { tool: "shop_settings", invoicePrefix: "<invalid>" },
    ])
  )
})

test("the manual settings form incorporates voice writes without overwriting untouched fields", () => {
  const original = createSeedState().shop
  const voiceCommit = { ...original, ownerName: "Voice Name", taxPercent: 18 }
  const originalInputs = shopSettingsFields(original)
  assert.equal(shopSettingsFields(voiceCommit).ownerName, "Voice Name")
  assert.equal(shopSettingsFields(voiceCommit).taxPercent, "18")
  assert.deepEqual(
    reviewedShopSettingsPatch(voiceCommit, {
      address: { base: originalInputs.address, value: "42 Synthetic Road" },
    }),
    { address: "42 Synthetic Road" }
  )
  assert.throws(
    () =>
      reviewedShopSettingsPatch(voiceCommit, {
        ownerName: { base: originalInputs.ownerName, value: "Manual Name" },
      }),
    /owner name changed/
  )
  assert.deepEqual(
    reviewedShopSettingsPatch(voiceCommit, {
      ownerName: { base: originalInputs.ownerName, value: " Voice Name " },
    }),
    {}
  )
})
