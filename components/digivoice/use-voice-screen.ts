"use client"

import * as React from "react"
import {
  voiceLabel, type CustomerFilter, type InsightsPeriod, type InvoiceFilter, type QueueFilter, type VoiceScreenTarget,
} from "@/lib/digi-ai/voice-screen"
import { useDigiVoice, type AppView } from "@/lib/digivoice/store"

const labels: Record<AppView, string> = {
  dashboard: "Dashboard", counter: "Counter", queue: "Order queue", catalogue: "Catalogue",
  invoices: "Invoices", customers: "Customer 360", insights: "Insights", settings: "Settings",
}
const filterLabels = {
  queue: { all: "All", urgent: "Urgent", high: "High", ready: "Ready", hold: "Hold" },
  invoices: { all: "All", unsent: "No email record", sent: "Recorded sends" },
  customers: { all: "All customers", dues: "Has dues", repeat: "Repeat buyers", new: "One-time buyers" },
  insights: { today: "Today", week: "This week", month: "This month", all: "All time" },
}
const defaults = { queue: "all", invoices: "all", customers: "all", insights: "week", catalogue: "all" } as const
type Filters = { queue: QueueFilter; invoices: InvoiceFilter; customers: CustomerFilter; insights: InsightsPeriod; catalogue: string }

export function useVoiceScreen(releaseInvoice: () => void, releaseCustomer: () => void) {
  const { view, setView, historyKey, getWorkspaceOwner, getWorkspaceSnapshot } = useDigiVoice()
  const root = React.useRef<HTMLDivElement>(null)
  const [filters, setFilters] = React.useState<Filters>(defaults)
  const [serial, setSerial] = React.useState(0)
  const pending = React.useRef<{
    target: VoiceScreenTarget
    scope: string
    owner: ReturnType<typeof getWorkspaceOwner>
    finish: (ok: boolean) => void
  } | null>(null)
  const updateFilter = React.useCallback(<View extends keyof Filters>(section: View, selection: Filters[View]) => {
    setFilters(current => current[section] === selection ? current : { ...current, [section]: selection })
  }, [])
  const open = React.useCallback(async (requested: VoiceScreenTarget) => {
    let target = requested
    if (target.view === "catalogue" && target.selection !== undefined && target.selection !== "all") {
      const requestedLabel = target.selection
      const matches = [...new Set(getWorkspaceSnapshot().products.map(product => product.category))]
        .filter(category => voiceLabel(category) === requestedLabel)
      if (matches.length !== 1) throw Error("Name one exact category shown in Catalogue.")
      target = { view: "catalogue", selection: matches[0] }
    }
    pending.current?.finish(false)
    const opened = await new Promise<boolean>(resolve => {
      const check = {
        scope: historyKey, owner: getWorkspaceOwner(), target,
        finish(ok: boolean) {
          window.clearTimeout(timeout)
          if (pending.current === check) pending.current = null
          resolve(ok)
        },
      }
      const timeout = window.setTimeout(() => check.finish(false), 1500)
      pending.current = check
      if (target.selection !== undefined) {
        switch (target.view) {
          case "queue": updateFilter(target.view, target.selection); break
          case "catalogue": updateFilter(target.view, target.selection); break
          case "invoices": releaseInvoice(); updateFilter(target.view, target.selection); break
          case "customers": releaseCustomer(); updateFilter(target.view, target.selection); break
          case "insights": updateFilter(target.view, target.selection); break
        }
      }
      if (target.view !== view) setView(target.view)
      setSerial(previous => previous + 1)
    })
    if (!opened) throw Error("Could not verify that screen or filter opened. Check the screen before trying again.")
    if (target.selection === undefined) return "Opened " + labels[target.view] + "."
    const selected = target.view === "catalogue"
      ? target.selection === "all" ? "All" : target.selection
      : filterLabels[target.view][target.selection as keyof (typeof filterLabels)[typeof target.view]] ?? target.selection
    return "Showing " + labels[target.view] + " · " + selected + "."
  }, [getWorkspaceOwner, getWorkspaceSnapshot, historyKey, releaseCustomer, releaseInvoice, setView, updateFilter, view])

  React.useLayoutEffect(() => {
    const check = pending.current
    if (!check) return
    if (historyKey !== check.scope || getWorkspaceOwner() !== check.owner) return check.finish(false)
    if (view !== check.target.view || root.current?.dataset.voiceView !== view) return
    if (check.target.selection !== undefined &&
        root.current.querySelector("[data-voice-selection]")?.getAttribute("data-voice-selection") !== check.target.selection) return
    check.finish(true)
  }, [filters, getWorkspaceOwner, historyKey, serial, view])
  React.useEffect(() => () => pending.current?.finish(false), [])

  return { root, filters, updateFilter, open }
}
