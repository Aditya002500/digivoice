import { expect, test } from "@playwright/test"

test("demo browser tests run without live service credentials", async ({ request }) => {
  const response = await request.get("/api/health")
  expect(response.ok()).toBe(true)
  expect((await response.json()).features).toEqual({
    demo: true,
    supabaseAuth: false,
    sharedShop: false,
    groundedAnswers: false,
    onlineVoiceInput: false,
    onlineVoiceOutput: false,
  })
})
