/* Only provide a generic offline navigation response. No CacheStorage, stored
 * pages, private workspace data, or write queue. Let updates activate normally
 * so a new worker can't reload a page while an order is being edited. */
const OFFLINE_HTML = `<!doctype html><html lang="en-IN">
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#f6f1e4"><title>Offline · DigiVoice</title>
<style>
:root{color-scheme:light dark;font:100% system-ui,sans-serif}
body{margin:0;background:#f6f1e4;color:#1c253a;min-height:100vh;min-height:100dvh;display:grid;place-items:center;box-sizing:border-box;padding:max(1rem,env(safe-area-inset-top)) max(1rem,env(safe-area-inset-right)) max(1rem,env(safe-area-inset-bottom)) max(1rem,env(safe-area-inset-left))}
main{width:min(100%,28rem);overflow-wrap:anywhere}h1{font-size:clamp(1.6rem,7vw,2.35rem);line-height:1.15}p{line-height:1.6}
a{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding-inline:1.15rem;border-radius:.7rem;color:white;background:#1e3a8a;font-weight:700;text-underline-offset:.18em}a:focus-visible{outline:3px solid #9f1239;outline-offset:4px}
@media(prefers-color-scheme:dark){body{background:#151b2b;color:#f6f1e4}a{background:#dce5ff;color:#14295f}}
</style>
<main><h1>DigiVoice is offline</h1><p>Reconnect to open your workspace. This screen doesn’t load stored shop records or queue changes.</p><a href="">Try again</a></main>
</html>`

self.addEventListener("activate", event => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener("fetch", event => {
  const request = event.request
  if (request.method !== "GET" || request.mode !== "navigate" ||
      request.destination !== "document") return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || url.search ||
      (url.pathname !== "/" && url.pathname !== "/demo")) return
  // Preserve real 401, redirects, HTTP failures and authentication checks.
  event.respondWith(fetch(request).catch(() => new Response(OFFLINE_HTML, {
    status: 503,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    },
  })))
})
