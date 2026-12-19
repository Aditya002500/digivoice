"use client"
import * as React from "react"
import { useTheme } from "next-themes"
import { useDigiVoice, type AppView } from "@/lib/digivoice/store"
import { downloadFile, invoicePdf } from "@/lib/digivoice/invoice-file"
import { invoiceGmailUrl } from "@/lib/digivoice/gmail"
import { detectLanguage } from "@/lib/digivoice/parser"
import {
  localPlan,
  needsPlanning,
  confirmationWord,
  readBrowserVoicePreferences,
  saveBrowserVoicePreferences,
  browserVoicePreferenceKey,
  DEFAULT_BROWSER_VOICE,
  type BrowserVoicePreferences,
} from "@/lib/digi-ai/voice-routing"
import { planSchema, readOnly, type Operation } from "@/lib/digi-ai/voice-tools"
import { preparePlan } from "@/lib/digi-ai/voice-executor"
import { correctNamedCartAdd } from "@/lib/digi-ai/named-cart-add"
import { parseVoiceCatalogueEdit, prepareVoiceCatalogueEdit } from "@/lib/digi-ai/voice-catalog-edit"
import { parseCsvReport, prepareCsvReport } from "@/lib/digi-ai/csv-reports"
import { dateKeyInIst } from "@/lib/digi-ai/periods"
import { hasSavedVoiceReturn, parseVoiceReturn, prepareVoiceReturn, type VoiceReturnReview } from "@/lib/digi-ai/voice-return"
import { appendAdvanceReversal, isAdvanceReversal, parseAdvanceReversal, prepareAdvanceReversal, type AdvanceReversalReview, appendAdvanceApplication, appendCustomerAdvance, isAdvanceApplication, isCustomerAdvance, parseAdvanceApplication, parseCustomerAdvance, prepareAdvanceApplication, prepareCustomerAdvance, type AdvanceApplicationReview, type CustomerAdvanceReview } from "@/lib/digi-ai/customer-advance"
import { voiceRecords } from "@/lib/digi-ai/voice-retrieval"
import type { AppState, ParsedCommand } from "@/lib/digivoice/types"

type Proposal = {
  id: string
  source: string
  original: string
  steps: Operation[]
  before: AppState
  preview: ReturnType<typeof preparePlan>
  expires: number
  revision: number
  owner: string
  csv?: ReturnType<typeof prepareCsvReport>
  returnReview?: VoiceReturnReview
  advanceReview?: CustomerAdvanceReview
  applicationReview?: AdvanceApplicationReview
  reversalReview?: AdvanceReversalReview
}

function isPrivateWorkspaceReview(plan: Proposal) {
  return Boolean(plan.csv || plan.returnReview || plan.advanceReview || plan.applicationReview || plan.reversalReview ||
    plan.steps.some(step => (step.tool === "cart_item" && step.order) ||
      (step.tool === "edit_product" && step.exactProductId)))
}

/** Per shop/profile, per browser. No microphone or cloud activity is triggered by reading preferences. */
export function useBrowserVoicePreferences(scope: string) {
  const cache = React.useRef<{
    scope: string
    value: BrowserVoicePreferences
  } | null>(null)
  const [snapshot, setSnapshot] = React.useState<{
    scope: string
    value: BrowserVoicePreferences
  } | null>(null)
  const current = React.useCallback((): BrowserVoicePreferences => {
    try {
      if (typeof window !== "undefined")
        return readBrowserVoicePreferences(window.localStorage, scope)
    } catch {
      // Keep the last verified choice when the browser temporarily blocks storage.
    }
    return cache.current?.scope === scope
      ? cache.current.value
      : DEFAULT_BROWSER_VOICE
  }, [scope])
  const refresh = React.useCallback(() => {
    const next = { scope, value: current() }
    cache.current = next
    setSnapshot(next)
  }, [current, scope])
  React.useEffect(() => {
    refresh()
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === browserVoicePreferenceKey(scope))
        refresh()
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [refresh, scope])
  const update = React.useCallback(
    (patch: Partial<BrowserVoicePreferences>) => {
      let value: BrowserVoicePreferences
      try {
        value = saveBrowserVoicePreferences(window.localStorage, scope, patch)
      } catch {
        throw Error("Voice preferences could not be saved in this browser.")
      }
      const next = { scope, value }
      cache.current = next
      setSnapshot(next)
      return value
    },
    [scope]
  )

  return {
    preferences:
      snapshot?.scope === scope ? snapshot.value : DEFAULT_BROWSER_VOICE,
    current,
    update,
  }
}

type VoicePlanOptions = {
  replyLocal?: (message: string, tone: "success" | "info" | "error") => void
  voicePreferences?: Pick<
    ReturnType<typeof useBrowserVoicePreferences>,
    "update"
  >
  getPanelMode?: () => "assistant" | "commands"
  setPanelMode?: (mode: "assistant" | "commands") => void
}
const VIEW_NAMES: Record<AppView, string> = {
  dashboard: "Dashboard",
  counter: "Counter",
  queue: "Order queue",
  catalogue: "Catalogue",
  customers: "Customers",
  invoices: "Invoices",
  settings: "Settings",
  insights: "Insights",
}
const delay = () => new Promise<void>((resolve) => setTimeout(resolve, 25))

export function useVoicePlan(
  reply: (message: string, tone: "success" | "info" | "error") => void,
  options?: VoicePlanOptions
) {
  const shop = useDigiVoice()
  const { setTheme, theme, resolvedTheme } = useTheme()
  const latest = React.useRef({ shop, theme, resolvedTheme, options })
  const screenHistory = React.useRef<{
    scope: string
    view: AppView
    previous: AppView[]
    goingBack?: AppView
  }>({
    scope: shop.historyKey,
    view: shop.view,
    previous: [],
  })
  React.useLayoutEffect(() => {
    latest.current = { shop, theme, resolvedTheme, options }
    const history = screenHistory.current
    if (history.scope !== shop.historyKey) {
      screenHistory.current = {
        scope: shop.historyKey,
        view: shop.view,
        previous: [],
      }
    } else if (history.view !== shop.view) {
      if (history.goingBack === shop.view) history.previous.pop()
      else history.previous = [...history.previous, history.view].slice(-20)
      history.goingBack = undefined
      history.view = shop.view
    }
  })
  const [proposal, setProposal] = React.useState<Proposal | null>(null)
  const [working, setWorking] = React.useState(false)
  const [enabled, setEnabled] = React.useState<boolean>()
  const lock = React.useRef(false)
  const consumed = React.useRef(new WeakSet<Proposal>())
  const [advanceAcknowledgedFor, setAdvanceAcknowledgedFor] = React.useState<string | null>(null)
  const [refundAcknowledgedFor, setRefundAcknowledgedFor] = React.useState<string | null>(null)
  const replyLocal = React.useCallback((message: string, tone: "success" | "info" | "error") => {
    (latest.current.options?.replyLocal ?? reply)(message, tone)
  }, [reply])
  const request = React.useRef<AbortController | null>(null)
  const memory = React.useRef<{
    turns: string[]
    expires: number
    owner: string
    cart: string
    waiting: boolean
  } | null>(null)
  React.useEffect(() => {
    const ctrl = new AbortController()
    fetch("/api/digi-ai/plan", { signal: ctrl.signal, cache: "no-store" })
      .then((r) => r.json())
      .then((data) =>
        setEnabled(
          data.configured === true &&
            (latest.current.shop.shared || data.requiresAuth !== true)
        )
      )
      .catch(() => {})
    return () => {
      ctrl.abort()
      request.current?.abort()
    }
  }, [])
  const reset = React.useCallback(() => {
    request.current?.abort()
    memory.current = null
    setProposal(null)
    setRefundAcknowledgedFor(null)
    setAdvanceAcknowledgedFor(null)
  }, [])

  const execute = React.useCallback(
    async (plan: Proposal) => {
      const { shop: live } = latest.current
      if (
        plan.expires < Date.now() ||
        plan.owner !== live.historyKey ||
        live.getWorkspaceSnapshot() !== plan.before ||
        live.getWorkspaceRevision() !== plan.revision
      )
        throw Error(
          "The shop changed or this request expired. Please repeat your request."
        )
      if (plan.reversalReview) {
        const { entry, istDay } = plan.reversalReview
        if (istDay !== dateKeyInIst(new Date())) throw Error("The India-time date changed. Review the reversal again.")
        const result = live.transact(current => {
          if (current !== plan.before || live.getWorkspaceRevision() !== plan.revision)
            throw Error("The shop changed. Review the reversal again.")
          return appendAdvanceReversal(current, entry)
        }, "")
        if (!result.ok) throw Error(result.message)
        if (!(await live.waitForWorkspaceSave()))
          throw Error("Saving is unverified. Check the exact invoice before retrying.")
        const stored = live.getWorkspaceSnapshot().customerAdvanceReversals?.find(row => row.id === entry.id)
        if (latest.current.shop.historyKey !== plan.owner || !isAdvanceReversal(stored) ||
            !Object.entries(entry).every(([key, value]) => stored[key as keyof typeof entry] === value))
          throw Error("Could not verify the reversal. Check the exact invoice before retrying.")
        replyLocal("Advance application reversed. The available advance and invoice due are restored. No money was moved.", "success")
        return
      }
      if (plan.applicationReview) {
        const { entry, istDay } = plan.applicationReview
        if (istDay !== dateKeyInIst(new Date())) throw Error("The India-time date changed. Review the application again.")
        const result = live.transact(current => {
          if (current !== plan.before || live.getWorkspaceRevision() !== plan.revision)
            throw Error("The shop changed. Review the application again.")
          return appendAdvanceApplication(current, entry)
        }, "")
        if (!result.ok) throw Error(result.message)
        if (!(await live.waitForWorkspaceSave()))
          throw Error("Saving is unverified. Check the exact invoice before retrying.")
        const stored = live.getWorkspaceSnapshot().customerAdvanceApplications?.find(row => row.id === entry.id)
        if (latest.current.shop.historyKey !== plan.owner || !isAdvanceApplication(stored) ||
            !Object.entries(entry).every(([key, value]) => stored[key as keyof typeof entry] === value))
          throw Error("Could not verify the application. Check the exact invoice before retrying.")
        replyLocal("Advance applied to the invoice. No new payment was recorded and no money was moved.", "success")
        return
      }
      if (plan.advanceReview) {
        const { entry, istDay } = plan.advanceReview
        if (istDay !== dateKeyInIst(new Date())) {
          throw Error("The India-time date changed. Review the advance again.")
        }
        const result = live.transact(current => {
          if (current !== plan.before || live.getWorkspaceRevision() !== plan.revision)
            throw Error("The shop changed. Review the advance again.")
          return appendCustomerAdvance(current, entry)
        }, "")
        if (!result.ok) throw Error(result.message)
        if (!(await live.waitForWorkspaceSave()))
          throw Error("Saving is unverified. Check the customer’s recorded advance before retrying.")
        const stored = live.getWorkspaceSnapshot().customerAdvances?.find(row => row.id === entry.id)
        if (latest.current.shop.historyKey !== plan.owner || !isCustomerAdvance(stored) ||
            !Object.entries(entry).every(([key, value]) => stored[key as keyof typeof entry] === value)) {
          throw Error("Could not verify the saved advance. Check the customer’s balance before retrying.")
        }
        replyLocal("Customer advance recorded. No invoice was paid and no money was moved.", "success")
        return
      }
      if (plan.csv) {
        if (plan.csv.istDay && plan.csv.istDay !== dateKeyInIst(new Date())) {
          throw Error("The India-time report date changed. Repeat the request.")
        }
        downloadFile(new Blob([plan.csv.body], { type: "text/csv;charset=utf-8" }), plan.csv.filename)
        replyLocal("CSV download requested: " + plan.csv.filename + ".", "success")
        return
      }
      if (plan.returnReview && plan.returnReview.istDay !== dateKeyInIst(new Date())) {
        throw Error("The India-time return date changed. Review the return again.")
      }
      const { state, results, effects } = plan.preview
      for (const op of effects) {
        const host = latest.current.options
        if (
          op.tool === "open_voice_panel" &&
          (!host?.getPanelMode || !host.setPanelMode)
        )
          throw Error(
            "This screen does not support switching Assistant and Commands modes."
          )
        if (op.tool === "voice_preferences" && !host?.voicePreferences)
          throw Error("Spoken-reply settings are unavailable in this panel.")
        if (
          op.tool === "navigate_back" &&
          !screenHistory.current.previous.length
        )
          throw Error("There is no previous DigiVoice screen.")
      }
      const messages = [...results]
      if (state !== plan.before) {
        memory.current = memory.current
          ? { ...memory.current, cart: state.activeOrderId }
          : null
        const result = live.transact((current) => {
          if (
            current !== plan.before ||
            current.voiceLogs.some((log) => log.id === plan.id)
          )
            throw Error("This action has already run or its records changed.")
          return {
            ...state,
            voiceLogs: [
              {
                id: plan.id,
                raw: plan.original,
                edited: plan.source,
                intent: "VOICE_PLAN",
                language: detectLanguage(plan.source),
                entities: { tools: plan.steps.map((s) => s.tool).join(", ") },
                status: "SUCCESS",
                confidence: 1,
                result: results.join("\n"),
                at: new Date().toISOString(),
              },
              ...current.voiceLogs,
            ],
          }
        }, "")
        if (!result.ok) throw Error(result.message)
        if (!(await live.waitForWorkspaceSave()))
          throw Error(
            "The change is visible locally but saving is unverified. Check storage before retrying."
          )
        const saved = live.getWorkspaceSnapshot()
        if (plan.returnReview &&
            (latest.current.shop.historyKey !== plan.owner || !hasSavedVoiceReturn(saved, plan.returnReview))) {
          throw Error("Could not verify that the return was saved. Check the exact invoice before retrying.")
        }
        if (latest.current.shop.historyKey !== plan.owner)
          throw Error("The shop changed before the saved change could be verified.")
        for (const step of plan.steps) {
          if (step.tool === "cart_item" && step.order) {
            const expected = state.orders.find(order => order.code.toUpperCase() === step.order!.toUpperCase())
            const actual = saved.orders.find(order => order.id === expected?.id)
            if (!expected || !actual || actual.totalPaise !== expected.totalPaise ||
                expected.items.length !== actual.items.length ||
                expected.items.some(line => !actual.items.some(item => item.id === line.id &&
                  item.productId === line.productId && item.quantity === line.quantity && item.unit === line.unit &&
                  item.lineTotalPaise === line.lineTotalPaise)))
              throw Error("The saved cart could not be verified. Check the order before retrying.")
          }
          if (step.tool === "edit_product" && step.exactProductId) {
            const expected = state.products.find(p => p.id === step.exactProductId)
            const actual = saved.products.find(p => p.id === step.exactProductId)
            if (!expected || !actual || expected.pricePaise !== actual.pricePaise ||
                expected.category !== actual.category || expected.minimumStock !== actual.minimumStock)
              throw Error("The saved product could not be verified. Check Catalogue before retrying.")
          }
        }
        const changedShopFields = plan.steps.flatMap((step) =>
          step.tool === "shop_settings"
            ? (Object.keys(step).filter(
                (key) => key !== "tool"
              ) as (keyof AppState["shop"])[])
            : []
        )
        if (
          !saved.voiceLogs.some((log) => log.id === plan.id) ||
          changedShopFields.some((key) => saved.shop[key] !== state.shop[key])
        )
          throw Error(
            "The saved shop values could not be verified. Check storage before retrying."
          )
      }
      for (const op of effects) {
        try {
          if (latest.current.shop.historyKey !== plan.owner)
            throw Error(
              "This voice request belongs to a different shop. Repeat the request."
            )
          if (op.tool === "navigate" || op.tool === "navigate_back") {
            const history = screenHistory.current
            const view =
              op.tool === "navigate" ? op.view : history.previous.at(-1)
            if (!view) throw Error("There is no previous DigiVoice screen.")
            if (latest.current.shop.view === view)
              messages.push("Already on " + VIEW_NAMES[view])
            else {
              if (op.tool === "navigate_back") history.goingBack = view
              live.setView(view)
              for (
                let tries = 0;
                tries < 30 && latest.current.shop.view !== view;
                tries++
              )
                await delay()
              if (latest.current.shop.view !== view) {
                history.goingBack = undefined
                throw Error("The screen change could not be verified.")
              }
              messages.push("Opened " + VIEW_NAMES[view])
            }
          } else if (op.tool === "open_voice_panel") {
            const host = latest.current.options
            const label = op.mode === "assistant" ? "Assistant" : "Commands"
            if (host?.getPanelMode?.() === op.mode)
              messages.push(label + " is already open.")
            else {
              host?.setPanelMode?.(op.mode)
              const applied = () =>
                latest.current.options?.getPanelMode?.() === op.mode
              for (let tries = 0; tries < 30 && !applied(); tries++)
                await delay()
              if (!applied())
                throw Error("The voice panel mode could not be verified.")
              messages.push("Opened " + label)
            }
          } else if (op.tool === "voice_preferences") {
            const host = latest.current.options?.voicePreferences
            if (!host)
              throw Error(
                "Spoken-reply settings are unavailable in this panel."
              )
            const applied = host.update({
              ...(op.spoken !== undefined && { spoken: op.spoken }),
              ...(op.language !== undefined && { language: op.language }),
            })
            if (op.spoken !== undefined)
              messages.push(
                "Spoken replies " +
                  (applied.spoken ? "enabled" : "disabled") +
                  " in this browser."
              )
            if (op.language !== undefined) {
              const label = {
                auto: "Automatic (including Hinglish)",
                en: "English",
                hi: "Hindi",
              }[applied.language]
              messages.push(
                "Spoken-reply language: " + label + " in this browser."
              )
            }
          } else if (op.tool === "set_theme") {
            setTheme(op.theme)
            const applied = () => {
              try {
                const current = latest.current
                return (
                  current.theme === op.theme &&
                  localStorage.getItem("theme") === op.theme &&
                  !!current.resolvedTheme &&
                  document.documentElement.classList.contains(
                    current.resolvedTheme
                  )
                )
              } catch {
                return false
              }
            }
            for (let tries = 0; tries < 30 && !applied(); tries++) await delay()
            if (!applied())
              throw Error(
                "The theme may have changed, but browser storage or appearance could not be verified."
              )
            messages.push("Theme set to " + op.theme + " in this browser.")
          } else if (op.tool === "export_records") {
            downloadFile(
              new Blob([JSON.stringify(state[op.section] ?? [], null, 2)], {
                type: "application/json",
              }),
              op.section + ".json"
            )
            messages.push("Download requested for " + op.section)
          } else {
            const bill = state.invoices.find((i) => i.number === op.invoice)!
            if (op.mode === "email") {
              const draft = window.open(
                invoiceGmailUrl(bill, state.shop, bill.customerEmail!),
                "_blank"
              )
              if (!draft) throw Error("Allow pop-ups to open the Gmail draft.")
              draft.opener = null
              messages.push("Opened Gmail draft for " + bill.number)
            } else {
              const workspace = latest.current.shop.getWorkspaceSnapshot()
              const pdf = await invoicePdf(bill, state.shop)
              const currentShop = latest.current.shop
              if (
                currentShop.historyKey !== plan.owner ||
                currentShop.getWorkspaceSnapshot() !== workspace
              )
                throw Error("Shop records changed before the PDF was ready. Repeat the request.")
              pdf.save(bill.number + ".pdf")
              messages.push("PDF download requested for " + bill.number)
            }
          }
        } catch (error) {
          throw Error(
            [
              ...messages,
              error instanceof Error
                ? error.message
                : "Could not finish the last step.",
            ].join("\n")
          )
        }
      }
      if (plan.returnReview) replyLocal(plan.returnReview.result, "success")
      else (isPrivateWorkspaceReview(plan) ? replyLocal : reply)(messages.join("\n"), "success")
    },
    [reply, replyLocal, setTheme]
  )

  const respond = React.useCallback(
    async (approve: boolean) => {
      if (!proposal || lock.current || consumed.current.has(proposal)) return
      const replyReview = isPrivateWorkspaceReview(proposal) ? replyLocal : reply
      if (approve && proposal.advanceReview && advanceAcknowledgedFor !== proposal.id) {
        replyLocal("Confirm that you already received this payment outside DigiVoice before recording it.", "info")
        return
      }
      if (approve && proposal.returnReview?.refund && refundAcknowledgedFor !== proposal.id) {
        replyLocal("Before confirming, acknowledge that you already issued this refund outside DigiVoice. No money was sent or recorded.", "info")
        return
      }
      if (isPrivateWorkspaceReview(proposal)) consumed.current.add(proposal)
      setAdvanceAcknowledgedFor(null)
      setRefundAcknowledgedFor(null)
      lock.current = true
      setProposal(null)
      setWorking(true)
      try {
        if (approve) await execute(proposal)
        else {
          memory.current = null
          replyReview(proposal.csv ? "Cancelled. No CSV downloaded." : "Cancelled. No changes saved.", "info")
        }
      } catch (error) {
        replyReview(
          error instanceof Error ? error.message : proposal.csv ? "Could not download the CSV." : "Unable to save changes.",
          "error"
        )
      } finally {
        lock.current = false
        setWorking(false)
      }
    },
    [advanceAcknowledgedFor, execute, proposal, refundAcknowledgedFor, reply, replyLocal]
  )

  const route = React.useCallback(
    async (text: string, parsed: ParsedCommand | undefined, original = text) => {
      if (lock.current) return true
      if (proposal) {
        const correction = correctNamedCartAdd(text, proposal.steps)
        if (correction) {
          if ("error" in correction) replyLocal(correction.error, "info")
          else {
            const current = latest.current.shop
            if (proposal.expires <= Date.now() || current.historyKey !== proposal.owner ||
                current.getWorkspaceRevision() !== proposal.revision ||
                current.getWorkspaceSnapshot() !== proposal.before) {
              consumed.current.add(proposal)
              setProposal(null)
              replyLocal("The cart review expired or shop records changed. Repeat the original request.", "info")
            } else {
              try {
                const preview = preparePlan(proposal.before, correction)
                consumed.current.add(proposal)
                setProposal({ ...proposal, id: crypto.randomUUID(), steps: correction, preview })
                replyLocal("Basket review updated. Confirm or cancel; nothing has been added yet.", "info")
              } catch (error) {
                replyLocal(error instanceof Error ? error.message : "Could not apply the correction. The previous review is unchanged.", "info")
              }
            }
          }
          return true
        }
        const choice = confirmationWord(text)
        if (choice === undefined)
          (isPrivateWorkspaceReview(proposal) ? replyLocal : reply)("Say confirm or cancel for the displayed plan.", "info")
        else await respond(choice)
        return true
      }
      const snapshot = shop.getWorkspaceSnapshot()
      const previous = memory.current
      const context =
        previous &&
        previous.owner === shop.historyKey &&
        previous.cart === shop.state.activeOrderId &&
        previous.expires > Date.now()
          ? previous
          : null
      const reversal = parseAdvanceReversal(text)
      if (reversal) {
        if ("message" in reversal) { replyLocal(reversal.message, "info"); return true }
        if (context?.waiting) {
          replyLocal("Answer the previous question before reversing an advance.", "info")
          return true
        }
        lock.current = true
        setWorking(true)
        const ctrl = new AbortController()
        request.current = ctrl
        try {
          if (!(await shop.waitForWorkspaceSave())) throw Error("Wait for the current shop changes to save.")
          ctrl.signal.throwIfAborted()
          if (latest.current.shop.historyKey !== shop.historyKey || shop.getWorkspaceSnapshot() !== snapshot)
            throw Error("Shop records changed. Repeat the request.")
          const now = Date.now()
          const id = crypto.randomUUID()
          const review = prepareAdvanceReversal(snapshot, reversal, id, now)
          setProposal({
            id, source: text, original, steps: [], before: snapshot,
            owner: shop.historyKey, revision: shop.getWorkspaceRevision(), expires: now + 90000,
            reversalReview: review,
            preview: { state: snapshot, effects: [], results: [review.summary] },
          })
          replyLocal("Review the exact invoice and balances before reversing the advance.", "info")
        } catch (error) {
          if (!ctrl.signal.aborted) replyLocal(error instanceof Error ? error.message : "Could not prepare the reversal.", "error")
        } finally {
          lock.current = false
          setWorking(false)
        }
        return true
      }
      const application = parseAdvanceApplication(text)
      if (application) {
        if ("message" in application) { replyLocal(application.message, "info"); return true }
        if (context?.waiting) {
          replyLocal("Answer the previous question before applying an advance.", "info")
          return true
        }
        lock.current = true
        setWorking(true)
        const ctrl = new AbortController()
        request.current = ctrl
        try {
          if (!(await shop.waitForWorkspaceSave())) throw Error("Wait for the current shop changes to save.")
          ctrl.signal.throwIfAborted()
          if (latest.current.shop.historyKey !== shop.historyKey || shop.getWorkspaceSnapshot() !== snapshot)
            throw Error("Shop records changed. Repeat the request.")
          const now = Date.now()
          const id = crypto.randomUUID()
          const review = prepareAdvanceApplication(snapshot, application, id, now)
          setProposal({
            id, source: text, original, steps: [], before: snapshot,
            owner: shop.historyKey, revision: shop.getWorkspaceRevision(), expires: now + 90000,
            applicationReview: review,
            preview: { state: snapshot, effects: [], results: [review.summary] },
          })
          replyLocal("Review the exact invoice, amount and remaining advance before confirming.", "info")
        } catch (error) {
          if (!ctrl.signal.aborted) replyLocal(error instanceof Error ? error.message : "Could not prepare the application.", "error")
        } finally {
          lock.current = false
          setWorking(false)
        }
        return true
      }
      const advance = parseCustomerAdvance(text)
      if (advance) {
        if ("message" in advance) { replyLocal(advance.message, "info"); return true }
        if (context?.waiting) {
          replyLocal("Answer the previous question before requesting an advance.", "info")
          return true
        }
        lock.current = true
        setWorking(true)
        const ctrl = new AbortController()
        request.current = ctrl
        try {
          if (!(await shop.waitForWorkspaceSave())) throw Error("Wait for the current shop changes to save.")
          ctrl.signal.throwIfAborted()
          if (latest.current.shop.historyKey !== shop.historyKey || shop.getWorkspaceSnapshot() !== snapshot)
            throw Error("Shop records changed. Repeat the request.")
          const now = Date.now()
          const id = crypto.randomUUID()
          const review = prepareCustomerAdvance(snapshot, advance, id, now)
          setAdvanceAcknowledgedFor(null)
          setProposal({
            id, source: text, original, steps: [], before: snapshot,
            owner: shop.historyKey, revision: shop.getWorkspaceRevision(), expires: now + 90000,
            advanceReview: review,
            preview: { state: snapshot, effects: [], results: [review.summary] },
          })
          replyLocal("Review the customer and already-received payment before recording the advance.", "info")
        } catch (error) {
          if (!ctrl.signal.aborted) replyLocal(error instanceof Error ? error.message : "Could not prepare the advance.", "error")
        } finally {
          lock.current = false
          setWorking(false)
        }
        return true
      }
      const exactReturn = parseVoiceReturn(text)
      if (exactReturn) {
        if ("message" in exactReturn) { replyLocal(exactReturn.message, "info"); return true }
        if (context?.waiting) {
          replyLocal("Answer the previous question before requesting a return.", "info")
          return true
        }
        lock.current = true
        setWorking(true)
        const ctrl = new AbortController()
        request.current = ctrl
        try {
          if (!(await shop.waitForWorkspaceSave())) throw Error("Wait for the current shop changes to save.")
          ctrl.signal.throwIfAborted()
          if (latest.current.shop.historyKey !== shop.historyKey || shop.getWorkspaceSnapshot() !== snapshot) {
            throw Error("Shop records changed. Repeat the request.")
          }
          const now = Date.now()
          const result = prepareVoiceReturn(snapshot, exactReturn, now)
          setRefundAcknowledgedFor(null)
          setProposal({
            id: crypto.randomUUID(), source: text, original, steps: [exactReturn], before: snapshot,
            owner: shop.historyKey, revision: shop.getWorkspaceRevision(), expires: now + 90000,
            returnReview: result.review,
            preview: { state: result.state, effects: [], results: [result.review.summary] },
          })
          replyLocal("Review the exact invoice line and refund record before confirming.", "info")
        } catch (error) {
          if (!ctrl.signal.aborted) replyLocal(error instanceof Error ? error.message : "Could not prepare that return.", "error")
        } finally {
          lock.current = false
          setWorking(false)
        }
        return true
      }
      const report = parseCsvReport(text)
      if (report) {
        if ("message" in report) replyLocal(report.message, "info")
        else {
          try {
            if (context?.waiting) {
              replyLocal("Answer the previous question before requesting a CSV.", "info")
              return true
            }
            const now = Date.now()
            const csv = prepareCsvReport(snapshot, report, now)
            setProposal({
              id: crypto.randomUUID(), source: text, original, steps: [], before: snapshot,
              owner: shop.historyKey, revision: shop.getWorkspaceRevision(), expires: now + 90000, csv,
              preview: { state: snapshot, effects: [], results: [csv.description] },
            })
            replyLocal("Review the local CSV download. Say confirm or cancel.", "info")
          } catch (error) {
            replyLocal(error instanceof Error ? error.message : "Could not prepare this report.", "error")
          }
        }
        return true
      }
      if (!parsed) return false
      const catalogueEdit = parseVoiceCatalogueEdit(text)
      const quick = localPlan(text, shop.view, latest.current.resolvedTheme)
      if (
        !catalogueEdit && !quick &&
        !context?.waiting &&
        (enabled === false || !needsPlanning(text, parsed))
      )
        return false
      const ctrl = new AbortController()
      request.current = ctrl
      lock.current = true
      setWorking(true)
      try {
        if (catalogueEdit && context?.waiting) {
          replyLocal("Answer the previous question before changing a catalogue product.", "info")
          return true
        }
        let steps = catalogueEdit ? prepareVoiceCatalogueEdit(catalogueEdit, snapshot) : quick
        if (!steps) {
          const followUp =
            context?.waiting ||
            /\b(it|them|him|her|same|that|this|usko|isko|ise|wahi)\b|उसे|इसे|वही/i.test(
              text
            )
          const prior = followUp ? (context?.turns ?? []) : []
          const response = await fetch("/api/digi-ai/plan", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              screen: shop.view,
              transcript: text,
              previous: prior,
              records: voiceRecords(shop.state, [...prior, text].join(" ")),
            }),
            signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(41000)]),
          })
          const data = await response.json().catch(() => null)
          if (
            data?.configured === false ||
            (!shop.shared &&
              (response.status === 401 || response.status === 403))
          ) {
            setEnabled(false)
            return false
          }
          if (!response.ok)
            throw Error(
              typeof data?.error === "string"
                ? data.error
                : "Planner access unavailable. Check your sign-in and provider settings."
            )
          steps = planSchema.parse(data.plan)
          if (steps.some(step => step.tool === "edit_product" && step.exactProductId)) {
            throw Error("For an exact catalogue edit, name one product and the field to change.")
          }
          if (steps.some(step => step.tool === "cart_item" && step.order)) {
            throw Error("For a named cart, give one full order number in a standalone add request.")
          }
          if (steps.some(step => step.tool === "return_item")) {
            throw Error("Give the full invoice number, exact line name, any quantity, method and reason in a standalone return request. No return was made.")
          }
          if (
            steps.some(
              (step) =>
                step.tool === "voice_preferences" ||
                step.tool === "open_voice_panel" ||
                step.tool === "navigate_back"
            )
          )
            throw Error(
              "Give the voice preference or navigation request on its own."
            )
        }
        ctrl.signal.throwIfAborted()
        if (latest.current.shop.getWorkspaceSnapshot() !== snapshot)
          throw Error("Shop records changed. Repeat the request.")
        const clarification = steps.find((s) => s.tool === "clarify")
        memory.current = {
          owner: shop.historyKey,
          cart: shop.state.activeOrderId,
          expires: Date.now() + 180000,
          turns: [
            ...(context?.waiting ? context.turns : []),
            text,
            ...(clarification ? [clarification.question] : []),
          ].slice(-4),
          waiting: !!clarification,
        }
        if (clarification) {
          reply(clarification.question, "info")
          return true
        }
        const presentationOnly = steps.every((step) =>
          [
            "navigate",
            "navigate_back",
            "open_voice_panel",
            "set_theme",
            "voice_preferences",
          ].includes(step.tool)
        )
        if (!presentationOnly && !(await shop.waitForWorkspaceSave()))
          throw Error("Wait for the current shop changes to save.")
        ctrl.signal.throwIfAborted()
        const plan = {
          id: crypto.randomUUID(),
          source: text,
          original,
          steps,
          before: snapshot,
          expires: Date.now() + 90000,
          owner: shop.historyKey,
          revision: shop.getWorkspaceRevision(),
          preview: preparePlan(snapshot, steps),
        }
        if (steps.every(readOnly)) await execute(plan)
        else {
          setProposal(plan)
          const replyReview = isPrivateWorkspaceReview(plan) ? replyLocal : reply
          replyReview("Review the proposed changes. Say confirm or cancel.", "info")
        }
        return true
      } catch (error) {
        if (!ctrl.signal.aborted)
          (catalogueEdit || quick?.some(step => step.tool === "cart_item" && step.order) ? replyLocal : reply)(
            error instanceof Error ? error.message : "Planning failed.",
            "error"
          )
        return true
      } finally {
        lock.current = false
        setWorking(false)
      }
    },
    [enabled, execute, proposal, reply, replyLocal, respond, shop]
  )
  return {
    route, working, proposal, respond, reset, enabled,
    advanceAcknowledged: Boolean(proposal?.id && advanceAcknowledgedFor === proposal.id),
    acknowledgeAdvance: (accepted: boolean) => setAdvanceAcknowledgedFor(accepted && proposal?.advanceReview ? proposal.id : null),
    refundAcknowledged: Boolean(proposal?.id && refundAcknowledgedFor === proposal.id),
    acknowledgeRefund: (accepted: boolean) => setRefundAcknowledgedFor(accepted && proposal?.returnReview?.refund ? proposal.id : null),
  }
}
