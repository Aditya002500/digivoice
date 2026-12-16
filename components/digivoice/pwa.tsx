"use client"

import * as React from "react"
import { Smartphone } from "lucide-react"
import { Panel } from "@/components/digivoice/ui"

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>
}

const InstallContext = React.createContext({
  installed: false,
  canPrompt: false,
  prompt: async (): Promise<"native" | "help"> => "help",
})

export function PwaProvider({ children }: { children: React.ReactNode }) {
  const event = React.useRef<InstallPrompt | null>(null)
  const [installed, setInstalled] = React.useState(false)
  const [canPrompt, setCanPrompt] = React.useState(false)

  React.useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)")
    const refresh = () => {
      setInstalled(standalone.matches ||
        (navigator as Navigator & { standalone?: boolean }).standalone === true)
    }
    const deferred = (e: Event) => {
      if (typeof (e as InstallPrompt).prompt !== "function") return
      e.preventDefault()
      event.current = e as InstallPrompt
      setCanPrompt(true)
    }
    const completed = () => {
      event.current = null
      setCanPrompt(false)
      setInstalled(true)
    }
    refresh()
    standalone.addEventListener("change", refresh)
    window.addEventListener("beforeinstallprompt", deferred)
    window.addEventListener("appinstalled", completed)
    if (process.env.NODE_ENV === "production" && window.isSecureContext &&
        "serviceWorker" in navigator) {
      // Installation still works via the browser if the worker is unavailable.
      void navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {})
    }
    return () => {
      standalone.removeEventListener("change", refresh)
      window.removeEventListener("beforeinstallprompt", deferred)
      window.removeEventListener("appinstalled", completed)
    }
  }, [])

  const prompt = React.useCallback(async (): Promise<"native" | "help"> => {
    const requested = event.current
    if (!requested) return "help"
    event.current = null
    setCanPrompt(false)
    try {
      // Invoke directly in the button gesture, not after an async lookup.
      await requested.prompt()
      return (await requested.userChoice).outcome === "accepted" ? "native" : "help"
    } catch {
      return "help"
    }
  }, [])
  return <InstallContext.Provider value={{ installed, canPrompt, prompt }}>{children}</InstallContext.Provider>
}

export function PwaInstallCard() {
  const { installed, canPrompt, prompt } = React.useContext(InstallContext)
  const [showHelp, setShowHelp] = React.useState(false)
  const helpId = React.useId()
  return (
    <Panel className="p-4">
      <section aria-label="DigiVoice installation" className="space-y-3">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary-text">
            <Smartphone className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-lg tracking-tight">{installed ? "DigiVoice is installed" : "Install DigiVoice"}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {installed ? "Open it from your home screen. Your shop still needs a connection." :
                "Open the counter from your home screen. An internet connection is still required for your shop."}
            </p>
          </div>
        </div>
        {!installed && <>
          <div className="flex flex-wrap gap-2">
            {canPrompt && <button type="button" className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground"
              onClick={() => { void prompt().then(result => { if (result === "help") setShowHelp(true) }) }}>
              Install app
            </button>}
            <button type="button" className="min-h-11 rounded-lg border px-4 text-sm font-semibold"
              aria-expanded={showHelp} aria-controls={helpId} onClick={() => setShowHelp(open => !open)}>
              How to install
            </button>
          </div>
          <div id={helpId} hidden={!showHelp} className="space-y-2 text-sm">
            <p><strong>Android (Chrome):</strong> Open the browser menu and choose Install app or Add to Home screen.</p>
            <p><strong>iPhone or iPad (Safari):</strong> Choose Share, then Add to Home Screen. Turn on Open as Web App if shown.</p>
            <p className="text-muted-foreground">You may need to sign in again. Browser-only demo records do not transfer automatically.</p>
          </div>
        </>}
      </section>
    </Panel>
  )
}
