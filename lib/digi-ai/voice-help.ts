import type { AppView } from "../digivoice/store"

const examples: Record<AppView, readonly string[]> = {
  dashboard: ["Open Counter", "Open Ready orders", "Show sales today"],
  counter: ["Add 2 kg Basmati Rice", "Add 2 kg Basmati Rice to order ORD-1049", "Check delivery status for order ORD-1049"],
  queue: ["Open Ready orders", "Open On hold orders", "Check delivery status for order ORD-1049"],
  catalogue: ["Open the Dairy category in Catalogue", "Download inventory CSV", "Open Counter"],
  customers: ["Open customers with dues", "Open customer phone 9876543210", "Open repeat customers"],
  invoices: ["Open unsent invoices", "Open invoice INV-20261216-0001", "Download invoice INV-20261216-0001 as PDF"],
  insights: ["Open Insights this month", "Download sales CSV for today", "Show sales today"],
  settings: ["Use dark theme", "Toggle theme", "Follow system appearance"],
}

export function voiceHelp(text: string, view: AppView, shared: boolean) {
  if (!/^(?:what can i say|what voice commands can i use|show (?:me )?(?:the )?voice commands|voice help|voice mein kya bolun|मैं क्या बोलूँ)[?.!।]*$/iu.test(text.trim())) return
  return [
    ...examples[view],
    ...(view === "queue" && shared ? ["Create tracking for order ORD-1049"] : []),
    ...(!["settings", "dashboard"].includes(view) ? ["Go back"] : []),
    ...(view !== "settings" ? ["Use dark theme"] : []),
    "Open Commands / Open Assistant",
  ]
}
