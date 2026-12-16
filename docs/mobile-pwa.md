# Install DigiVoice on a phone or tablet

Deploy the existing Next.js server build on the shop's **HTTPS URL**. You don't need an app store or a separate site. Use the same URL and account as in the browser; the home-screen app may ask you to sign in again.

- **Android (Chrome):** In DigiVoice, go to **Settings → Install DigiVoice**. If **Install app** is available, tap it. Otherwise, open Chrome's menu and choose **Install app** or **Add to Home screen**.
- **iPhone or iPad (Safari):** Open **Share → Add to Home Screen**, enable **Open as Web App** if shown, then tap **Add**.

The app uses a standalone window with the normal shop entry point, mobile controls, and its own launcher icon. Settings also shows the steps if the browser doesn't offer an install prompt.

## Connectivity and sign-in

This PWA is **online-first**, not an offline register. If the app can't reach the server on a clean top-level launch, it shows a reconnect screen. It doesn't cache shop pages, invoice/customer records, sign-in flows, or API responses, and it doesn't queue writes. A browser-only demo and a home-screen instance may use separate local storage; don't rely on demo records migrating between them. An authenticated shop uses its existing shared workspace after sign-in.

Microphone availability still depends on HTTPS, the browser, device permissions, and the selected speech service. The editable **Commands** input remains available without the microphone; don't treat installation as permission to record audio.

The PNG icons use the shop mark and separate launcher, maskable, and Apple sizes. The service worker is registered only by a production build; localhost is supported for tests. Registration does not automatically prompt or install, and a worker update doesn't force an open till to reload.

## Verify after deploying

On real Android Chrome and iPhone/iPad Safari, install from the deployed HTTPS URL, launch from the icon, sign in, and open the counter. Check opening Digi, entering a command with the keyboard, denying microphone permission, rotating or resizing on a tablet, then disconnecting and relaunching. Reconnect and verify that sign-in and navigation still work. Real standalone installs and the mobile software keyboard need device testing in addition to browser emulation.

See [Chrome install requirements](https://web.dev/articles/install-criteria) and [Apple's home-screen setup](https://support.apple.com/guide/iphone/iphea86e5236/ios).
