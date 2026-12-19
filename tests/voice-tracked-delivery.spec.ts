import { expect, test } from "@playwright/test"

test("tracked delivery requests cannot open a review or send a shop action from the public demo", async ({
  page,
}) => {
  const requests: string[] = []
  await page.route("**/api/digi-ai/**", (route) => {
    if (route.request().method() !== "GET") requests.push(route.request().url())
    return route.fulfill({ json: { configured: false } })
  })
  await page.goto("/demo")
  const digi = page.getByRole("region", { name: "Digi" })
  const history = page.getByRole("log", { name: "Conversation history" })
  const input = digi.getByPlaceholder(
    "Ask Digi — sales, stock, bills or commands"
  )
  await input.fill("Create tracking for order ORD-1049")
  await input.press("Enter")
  const notHosted = history.getByText(
    /Durable delivery tracking needs a signed-in shop/
  )
  await expect(notHosted).toHaveCount(1)
  await digi.getByRole("button", { name: "Commands", exact: true }).click()
  await digi
    .getByRole("textbox", { name: "Editable transcript" })
    .fill("Update tracked delivery for order ORD-1049 to Processing")
  await digi.getByRole("button", { name: "Run command" }).click()
  await expect(notHosted).toHaveCount(2)
  await expect(
    digi.getByText("Create delivery tracking?", { exact: true })
  ).toHaveCount(0)
  await expect(
    digi.getByText("Move delivery to Processing?", { exact: true })
  ).toHaveCount(0)
  expect(requests).toEqual([])
})
