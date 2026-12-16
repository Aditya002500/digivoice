import { expect, test, type Locator, type Page } from "@playwright/test"

type PwaIcon = { src: string; sizes: string; type?: string; purpose?: string }

async function stayLocal(page: Page) {
  await page.context().route(/^https?:\/\/(?!127\.0\.0\.1(?=[:/])|localhost(?=[:/]))/u, route => route.abort())
}

test("DigiVoice advertises a standalone public manifest and real install icons", async ({ page, browserName }, testInfo) => {
  await stayLocal(page)
  await page.goto("/demo")
  const manifestLink = page.locator('link[rel="manifest"]')
  await expect(manifestLink).toHaveAttribute("href", "/manifest.webmanifest")

  const manifestResponse = await page.request.get("/manifest.webmanifest")
  expect(manifestResponse.ok()).toBe(true)
  expect(manifestResponse.headers()["content-type"]).toMatch(/application\/(?:manifest\+json|json)/i)
  const manifest = await manifestResponse.json() as {
    name: string; id: string; start_url: string; scope: string; display: string; icons: PwaIcon[]
  }
  expect(manifest).toMatchObject({ name: "DigiVoice", id: "/", start_url: "/", scope: "/", display: "standalone" })
  expect(manifest.icons.map(icon => icon.src).sort()).toEqual([
    "/pwa/icon-192.png", "/pwa/icon-512.png", "/pwa/maskable-512.png",
  ])
  const purposes = (icon: PwaIcon) => (icon.purpose ?? "any").split(/\s+/)
  const dims = (icon: PwaIcon) => icon.sizes.split(/\s+/)
  for (const size of ["192x192", "512x512"]) {
    expect(manifest.icons.some(icon => dims(icon).includes(size) && purposes(icon).includes("any"))).toBe(true)
  }
  expect(manifest.icons.some(icon =>
    purposes(icon).includes("maskable") && dims(icon).includes("512x512"))).toBe(true)

  for (const icon of manifest.icons.filter(icon => icon.type === "image/png")) {
    const url = new URL(icon.src, manifestResponse.url())
    expect(url.origin).toBe(new URL(manifestResponse.url()).origin)
    expect(url.search).toBe("")
    const response = await page.request.get(url.href)
    expect(response.ok()).toBe(true)
    expect(response.headers()["content-type"]).toMatch(/^image\/png(?:;|$)/i)
    const png = await response.body()
    expect(png.length).toBeGreaterThan(24)
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a")
    expect(png.subarray(12, 16).toString("ascii")).toBe("IHDR")
    expect(dims(icon)).toContain(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`)
  }
  for (const size of ["192x192", "512x512"]) {
    expect(manifest.icons.some(icon => icon.type === "image/png" && dims(icon).includes(size))).toBe(true)
  }
  expect(manifest.icons.some(icon => icon.type === "image/png" && purposes(icon).includes("maskable") &&
    dims(icon).includes("512x512"))).toBe(true)

  const appleTouchIcon = page.locator('link[rel="apple-touch-icon"]').first()
  await expect(appleTouchIcon).toHaveAttribute("href", "/pwa/apple-touch-180.png")
  const appleUrl = new URL((await appleTouchIcon.getAttribute("href"))!, manifestResponse.url())
  expect(appleUrl.origin).toBe(new URL(manifestResponse.url()).origin)
  const appleResponse = await page.request.get(appleUrl.href)
  expect(appleResponse.ok()).toBe(true)
  const applePng = await appleResponse.body()
  expect(applePng.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a")
  expect(applePng.readUInt32BE(16)).toBe(180)
  expect(applePng.readUInt32BE(20)).toBe(180)

  if (browserName === "chromium") {
    const cdp = await page.context().newCDPSession(page)
    try {
      const diagnostics = await cdp.send("Page.getInstallabilityErrors")
      const blockers = diagnostics.installabilityErrors.filter(({ errorId }) =>
        /manifest|start-url|scope|icon/i.test(errorId))
      expect(blockers).toEqual([])
      testInfo.annotations.push({ type: "Chromium installability diagnostic", description:
        diagnostics.installabilityErrors.map(({ errorId }) => errorId).join(", ") || "No diagnostic errors" })
    } catch (error) {
      if (!/wasn't found|not supported|Unknown method/i.test(String(error))) throw error
      testInfo.annotations.push({ type: "Chromium installability diagnostic", description: "CDP command not supported" })
    } finally {
      await cdp.detach()
    }
  }
})

const cacheNames = (page: Page) => page.evaluate(() => caches.keys())

test("an installed worker shows only the public offline notice, not a cached shop or API", async ({ page }) => {
  await stayLocal(page)
  const workerFile = await page.request.get("/sw.js")
  expect(workerFile.ok()).toBe(true)
  expect(workerFile.headers()["content-type"]).toMatch(/(?:application|text)\/javascript/i)

  await page.goto("/demo")
  await expect(page.getByRole("navigation", { name: "Main", exact: true })).toBeVisible()
  await expect.poll(async () => await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration("/")
    return registration?.active ? new URL(registration.active.scriptURL).pathname : null
  })).toBe("/sw.js")
  // A reload ensures the page is actually controlled, not just registered.
  await page.reload({ waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller))
  expect(await page.evaluate(() => navigator.serviceWorker.controller &&
    new URL(navigator.serviceWorker.controller.scriptURL).pathname)).toBe("/sw.js")
  expect(await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration("/")
    return registration && new URL(registration.scope).pathname
  })).toBe("/")

  // Exercise the real anonymous local route before cutting the network. It is
  // not signed in, and the browser context contains synthetic demo data only.
  await page.evaluate(async () => {
    await fetch("/api/workspace", { cache: "no-store" })
  })
  expect(await cacheNames(page)).toEqual([])

  await page.context().setOffline(true)
  try {
    const api = await page.evaluate(async () => {
      try {
        const response = await fetch("/api/workspace", { cache: "no-store" })
        return { type: response.headers.get("content-type"), status: response.status }
      } catch {
        return null
      }
    })
    expect(api).toBeNull()
    for (const route of ["/demo", "/"]) {
      const response = await page.goto(route, { waitUntil: "domcontentloaded" })
      expect(response?.fromServiceWorker()).toBe(true)
      expect(response?.status()).toBe(503)
      expect(response?.headers()["cache-control"]).toBe("no-store")
      await expect(page.getByRole("heading", { name: "DigiVoice is offline", exact: true })).toBeVisible()
      await expect(page.getByText(/reconnect|online|internet/i).first()).toBeVisible()
      await expect(page.getByRole("navigation", { name: /^(?:Main|Mobile navigation)$/u })).toHaveCount(0)
      expect(await cacheNames(page)).toEqual([])
    }
    const other = await page.context().newPage()
    try {
      for (const route of ["/login", "/demo?synthetic=query"]) {
        await expect(other.goto(route, { waitUntil: "domcontentloaded" })).rejects.toThrow(/ERR_INTERNET_DISCONNECTED|ERR_FAILED/)
      }
    } finally {
      await other.close()
    }
  } finally {
    await page.context().setOffline(false)
  }
  await page.getByRole("link", { name: "Try again", exact: true }).click()
  await expect(page.getByRole("navigation", { name: "Main", exact: true })).toBeVisible()
  expect(await cacheNames(page)).toEqual([])
})

test("Settings explains installation and triggers a deferred prompt only on user gesture", async ({ page }) => {
  await stayLocal(page)
  await page.goto("/demo")
  await page.getByRole("navigation", { name: "Main", exact: true })
    .getByRole("button", { name: "Settings", exact: true }).click()
  const card = page.getByRole("region", { name: "DigiVoice installation" })
  await expect(card.getByRole("heading", { name: "Install DigiVoice", exact: true })).toBeVisible()
  const help = card.getByRole("button", { name: "How to install", exact: true })
  await help.click()
  await expect(card.getByText(/iPhone or iPad/)).toBeVisible()
  await expect(card.getByText(/Browser-only demo records do not transfer/)).toBeVisible()
  await help.click()
  await expect(help).toHaveAttribute("aria-expanded", "false")

  const initialPrompt = await page.evaluate(() => {
    const w = window as Window & { installCalls?: boolean[] }
    w.installCalls = []
    const deferred = new Event("beforeinstallprompt", { cancelable: true })
    Object.assign(deferred, {
      prompt: async () => { w.installCalls?.push(navigator.userActivation.isActive) },
      userChoice: Promise.resolve({ outcome: "dismissed" }),
    })
    window.dispatchEvent(deferred)
    return { handled: deferred.defaultPrevented, calls: w.installCalls.length }
  })
  expect(initialPrompt).toEqual({ handled: true, calls: 0 })
  await card.getByRole("button", { name: "Install app", exact: true }).click()
  expect(await page.evaluate(() => (window as Window & { installCalls?: boolean[] }).installCalls)).toEqual([true])
  await expect(help).toHaveAttribute("aria-expanded", "true")

  // Only simulate the platform event; this does not claim an actual OS installation.
  await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")))
  await expect(card.getByRole("heading", { name: "DigiVoice is installed", exact: true })).toBeVisible()
  await expect(card.getByRole("button", { name: "Install app", exact: true })).toHaveCount(0)
})

async function fitsViewport(locator: Locator, width: number, minHitHeight = 0) {
  const box = await locator.boundingBox()
  expect(box).toBeTruthy()
  expect(box!.x).toBeGreaterThanOrEqual(-1)
  expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1)
  expect(box!.height).toBeGreaterThanOrEqual(minHitHeight)
  return box!
}

async function noHorizontalPageScroll(page: Page, width: number) {
  const size = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }))
  expect(size.client).toBe(width)
  expect(size.scroll).toBeLessThanOrEqual(size.client + 1)
}

for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
  test.describe(`mobile ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 1 })

    test("bottom navigation, billing counter and Digi are usable without page overflow", async ({ page }) => {
      await stayLocal(page)
      await page.goto("/demo")
      const nav = page.getByRole("navigation", { name: "Mobile navigation" })
      await expect(nav).toBeVisible()
      await expect(page.getByTestId("desktop-ambient")).toHaveCount(0)
      await expect(page.getByRole("navigation", { name: "Main", exact: true })).toBeHidden()
      const dashboard = nav.getByRole("button", { name: "Home", exact: true })
      await expect(dashboard).toHaveAttribute("aria-current", "page")
      const bar = await fitsViewport(nav, viewport.width)
      expect(bar.y + bar.height).toBeLessThanOrEqual(viewport.height + 1)
      const buttons = await nav.getByRole("button").all()
      expect(buttons.length).toBeGreaterThanOrEqual(5)
      for (const button of buttons) await fitsViewport(button, viewport.width, 44)
      await noHorizontalPageScroll(page, viewport.width)

      const counter = nav.getByRole("button", { name: "Counter", exact: true })
      await counter.tap()
      await expect(counter).toHaveAttribute("aria-current", "page")
      await expect(page.getByRole("heading", { name: "Billing counter" })).toBeVisible()
      await noHorizontalPageScroll(page, viewport.width)

      await nav.getByRole("button", { name: "More", exact: true }).tap()
      const sections = page.getByRole("dialog", { name: "All sections" })
      await expect(sections).toBeVisible()
      await fitsViewport(sections, viewport.width)
      await sections.getByRole("button", { name: "Close", exact: true }).tap()
      await expect(sections).toHaveCount(0)

      const toggleDigi = page.getByRole("button", { name: "Toggle Digi", exact: true }).last()
      const floating = await fitsViewport(toggleDigi, viewport.width, 44)
      expect(floating.y + floating.height).toBeLessThanOrEqual(bar.y + 1)
      await toggleDigi.tap()
      const digi = page.getByRole("region", { name: "Digi" })
      await expect(digi).toBeVisible()
      await fitsViewport(digi, viewport.width)
      const ask = digi.getByPlaceholder("Ask Digi — sales, stock, bills or commands")
      await expect(ask).toBeVisible()
      await fitsViewport(ask, viewport.width)
      await digi.getByRole("button", { name: "Commands", exact: true }).tap()
      const draft = digi.getByRole("textbox", { name: "Editable transcript" })
      await expect(draft).toBeEditable()
      await fitsViewport(draft, viewport.width)
      await draft.tap()
      await expect(nav).toBeHidden()
      expect(await draft.evaluate(node => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(16)
      await draft.blur()
      await expect(nav).toBeVisible()
      await noHorizontalPageScroll(page, viewport.width)
      await digi.getByRole("button", { name: "Close Digi", exact: true }).tap()
      await expect(digi).toHaveCount(0)
      await expect(counter).toHaveAttribute("aria-current", "page")
      await nav.getByRole("button", { name: "More", exact: true }).tap()
      await sections.getByRole("button", { name: "Settings", exact: true }).tap()
      const installCard = page.getByRole("region", { name: "DigiVoice installation" })
      await expect(installCard.getByRole("heading", { name: "Install DigiVoice" })).toBeVisible()
      await fitsViewport(installCard, viewport.width)
      await noHorizontalPageScroll(page, viewport.width)
    })
  })
}
