"use client"
import { parseAdvanceReversal, parseAdvanceApplication, parseCustomerAdvance } from "@/lib/digi-ai/customer-advance"
import { parseVoiceReturn } from "@/lib/digi-ai/voice-return"
import { parseCsvReport } from "@/lib/digi-ai/csv-reports"
import { useTheme } from "next-themes"
import { wasteStock, batchChange } from "@/lib/digivoice/transactions"
import { businessAnswer,splitRequest } from "@/lib/digivoice/intelligence"

import { captureCommand, recognizeRecording, speechProvider } from "@/lib/digi-ai/recording"
import { recordingError,voiceStats } from "@/lib/digi-ai/transcription"
import * as React from "react"
import {
  Bot,
  Check,
  CircleAlert,
  Loader2,
  Mic,
  RefreshCw,
  Server,
  Sparkles,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from "lucide-react"

import AIInputSearch from "@/components/kokonutui/ai-input-search"
import AIVoice from "@/components/kokonutui/ai-voice"
import { StatusIsland, type IslandTask } from "@/components/kokonutui/status-island"
import { useBrowserVoicePreferences, useVoicePlan } from "./use-voice-plan"
import { confirmationWord, compoundRequest } from "@/lib/digi-ai/voice-routing"
import { isWakeOnly, stripWakePhrase } from "@/lib/digi-ai/wake"
import {
  assistantResult,
  assistantTurn,
  engineConfigured,
  getEngineHealth,
  getOnlineVoiceStatus,
  getRagStatus,
  ragTurn,
  resetAssistant,
  speak,
  speakOnline,

  runTool,
  type OnlineVoiceStatus,
  type RagStatus,
} from "@/lib/digi-ai/client"
import { isDevanagari, speechText, speaksHindi } from "@/lib/digi-ai/speech"
import {
  browserBrainReady,
  browserBrainSupported,
  browserTurn,
  guardBrowserReply,
  loadBrowserBrain,
  resetBrowserBrain,
  resolveBrowserLocal,
  retryBrowserBrain,
  setBrowserProgressListener,
  setupMessage,
  type BrowserProgress,
} from "@/lib/digi-ai/browser-brain"
import { resolveBrowserWrite } from "@/lib/digi-ai/browser-writes"
import { describeProposal, isSensitiveTool } from "@/lib/digi-ai/confirmation"
import { authorizeReviewedWrite, matchesWorkspaceReview, type WorkspaceReview } from "@/lib/digi-ai/workspace-review"
import {
  applyWriteTool,
  runReadTool,
} from "@/lib/digi-ai/tool-executor"
import {
  isToolName,
  isWriteTool,
  parseToolArguments,
} from "@/lib/digi-ai/tool-schemas"
import { planButlerTurn, type ButlerTurn } from "@/lib/digi-ai/butler-turn"
import { currentButlerContext, type ButlerContext } from "@/lib/digi-ai/butler-context"
import { parseCustomerNavigation, type CustomerSelector } from "@/lib/digi-ai/customer-navigation"
import { parseInvoiceNavigation } from "@/lib/digi-ai/invoice-navigation"
import { readStandaloneInvoiceStatus } from "@/lib/digi-ai/invoice-status"
import { readOrderDeliveryStatus } from "@/lib/digi-ai/order-delivery-status"
import { parseVoiceScreen, type VoiceScreenTarget } from "@/lib/digi-ai/voice-screen"
import { namedCartAdd } from "@/lib/digi-ai/named-cart-add"
import { parseVoiceCatalogueEdit } from "@/lib/digi-ai/voice-catalog-edit"
import { parseTrackedDeliveryVoice, prepareTrackedDelivery } from "@/lib/digi-ai/tracked-delivery-voice"
import { voiceHelp } from "@/lib/digi-ai/voice-help"
import { resolveExactCustomerReport } from "@/lib/digi-ai/browser-reads"
import { butlerIssue, butlerLanguage, localize, readToolResult, toolResult } from "@/lib/digi-ai/butler-responses"
import { downloadFile, invoicePdf } from "@/lib/digivoice/invoice-file"
import { invoiceGmailUrl } from "@/lib/digivoice/gmail"
import { QUICK_PROMPTS } from "@/lib/digi-ai/assistant-prompt"
import { parseCommand } from "@/lib/digivoice/parser"
import type { AppState, Intent } from "@/lib/digivoice/types"
import type {
  AssistantResponse,
  EngineHealth,
  ToolProposal,
} from "@/lib/digi-ai/types"
import { EngineError } from "@/lib/digi-ai/types"
import { useDigiVoice } from "@/lib/digivoice/store"
import { cn } from "@/lib/utils"

interface ChatEntry {
  id: string
  role: "user" | "assistant"
  text: string
  tone?: "error" | "success" | "info"
  via?: "voice" | "typed" | "system"
  /** Retrieved record titles behind a grounded server answer. */
  sources?: string[]
}

type PendingAction = {
  preview: ReturnType<typeof describeProposal>
  busy: boolean
  review: WorkspaceReview<AppState>
} & ({ proposal: ToolProposal; turn?: ButlerTurn } | { proposal?: undefined; turn: ButlerTurn })

interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult:
    | ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void)
    | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}

/**
 * Cart and workflow commands Digi executes deterministically.
 * "create a new cart for Rahul" opens an empty cart instead of being
 * answered by a model.
 */
const CART_COMMAND_INTENTS = new Set<Intent>([
  "CREATE_ORDER",
  "SWITCH_ORDER",
  "ADD_ITEM",
  "ADD_ITEM_WITH_DISCOUNT",
  "SET_ITEM_DISCOUNT",
  "CLEAR_ITEM_DISCOUNT",
  "REMOVE_ITEM",
  "CLEAR_CART",
  "UPDATE_ITEM",
  "CORRECT_ACTION",
  "UNDO_ACTION",
  "REDO_ACTION",
  "RENAME_CART",
  "REPEAT_ORDER",
  "HOLD_ORDER",
  "RESUME_ORDER",
  "MARK_PENDING",
  "MARK_READY",
  "FINALIZE_ORDER",
  "GENERATE_INVOICE",
  "SEND_INVOICE",
  "SET_PRIORITY",
  "CANCEL_ORDER",
])

let localSequence = 0
function localId(prefix: string) {
  localSequence += 1
  return `${prefix}-${Date.now().toString(36)}-${localSequence.toString(36)}`
}

function field(value: unknown) {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : ""
}

function toolLabel(name: string) {
  return name.replaceAll("_", " ")
}

function localResult(name: string, result: Record<string, unknown>) {
  if (name === "add_priority_item") {
    return `Added “${field(result.title)}” to the priority list.`
  }
  if (name === "update_inventory") {
    return `${field(result.product)} stock is now ${field(result.stockLabel)}.`
  }
  if (name === "generate_bill") {
    return result.alreadyBilled
      ? `Invoice ${field(result.invoice)} already exists, so nothing new was created.`
      : `Invoice ${field(result.invoice)} is ready for ${field(result.customer)} for ${field(result.total)}.`
  }
  if (name === "record_customer_payment") {
    return `Recorded ${field(result.amount)} from ${field(result.customer)}. Outstanding is now ${field(result.outstandingAfter)}.`
  }
  if (name === "create_delivery") {
    return `Delivery ${field(result.tracking)} is tracked for ${field(result.order)}. Status: ${field(result.status)}.`
  }
  if (name === "update_delivery_status") {
    return `Delivery ${field(result.tracking)} moved to ${field(result.status)}.`
  }
  return "The shop operation completed, sir."
}

/** Names that mark a voice as male, female, or a higher-quality engine. */
const MALE_VOICE_HINTS = [
  "male",
  "daniel",
  "george",
  "ryan",
  "thomas",
  "alan",
  "arthur",
  "oliver",
  "james",
  "david",
  "guy",
  "hemant",
  "ravi",
  "madhur",
  "pratham",
  "rohan",
  "prabhat",
]
const FEMALE_VOICE_HINTS = [
  "female",
  "woman",
  "swara",
  "neerja",
  "heera",
  "libby",
  "sonia",
  "hazel",
  "samantha",
  "veena",
  "lekha",
  "cori",
  "jenny",
  "amy",
  "kathleen",
  "zira",
  "susan",
  "karen",
  "moira",
  "tessa",
  "fiona",
  "serena",
]

/**
 * Pick a calm male voice: British English first for the butler feel, then
 * Indian English, and a male Hindi voice for Hindi replies. Natural/neural
 * voices win over legacy ones, and female voices are only used as a last
 * resort when no male voice exists.
 */
function pickBrowserVoice(hindi: boolean, localOnly = false) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return null
  }
  const voices = window.speechSynthesis.getVoices()
  if (!voices.length) return null
  let best: { voice: SpeechSynthesisVoice; score: number } | null = null
  for (const voice of voices) {
    if (localOnly && !voice.localService) continue
    const lang = (voice.lang ?? "").toLowerCase().replace(/_/g, "-")
    if (hindi ? !lang.startsWith("hi") : !lang.startsWith("en")) continue
    const name = (voice.name ?? "").toLowerCase()
    let score = 0
    if (!hindi) {
      if (lang.startsWith("en-gb")) score += 8
      else if (lang.startsWith("en-in")) score += 6
      else score += 1
    }
    if (FEMALE_VOICE_HINTS.some((hint) => name.includes(hint))) {
      score -= 12
    } else if (MALE_VOICE_HINTS.some((hint) => name.includes(hint))) {
      score += 6
    }
    if (/(natural|neural|online|premium|enhanced)/.test(name)) score += 4
    if (name.includes("google")) score += 3
    if (!best || score > best.score) best = { voice, score }
  }
  return best?.voice ?? null
}

export function DigiAiPanel({
  onClose,
  onOpenInvoice,
  onOpenCustomer,
  onVoiceScreen,
}: {
  onClose: () => void
  onOpenInvoice: (number: string) => Promise<string>
  onOpenCustomer: (selector: CustomerSelector) => Promise<string>
  onVoiceScreen: (target: VoiceScreenTarget) => Promise<string>
}) {
  const {
    state,
    historyKey,
    shared,
    adoptWorkspace,
    getWorkspaceRevision, getWorkspaceOwner, getWorkspaceSnapshot,
    requestConfirmation, confirmAction, runCommand, waitForWorkspaceSave, lastOutcome, confirmation: storeConfirmation,
    createOrder, switchOrder, clearCart, cancelOrder, undoOrder, redoOrder, holdOrder, markPending, resumeOrder, markReady, setPriority, updateOrderCustomer,
    registerCustomer, recordExpense, applyCartDiscount, closeDay, view,
    setItemQuantity, removeItem, repeatOrder, updateProduct, updateShop, transact, setView,
  } = useDigiVoice()
  const { setTheme } = useTheme()
  const readWorkspaceStamp = React.useCallback(() => ({
    revision: getWorkspaceRevision(),
    owner: getWorkspaceOwner(),
    snapshot: getWorkspaceSnapshot(),
  }), [getWorkspaceRevision, getWorkspaceOwner, getWorkspaceSnapshot])
  const stampReview = React.useCallback(() => ({
    ...readWorkspaceStamp(),
    reviewedAt: Date.now(),
  }), [readWorkspaceStamp])

  const [messages, setMessages] = React.useState<ChatEntry[]>(() => {
    if (!historyKey || typeof window === "undefined") return []
    try {
      const rows = JSON.parse(sessionStorage.getItem(historyKey) ?? "[]")
      return Array.isArray(rows) ? rows.filter(row => row && typeof row.text === "string" &&
        typeof row.id === "string" && ["assistant", "user"].includes(row.role) &&
        (!row.sources || (Array.isArray(row.sources) && row.sources.every((source:unknown) => typeof source === "string")))) : []
    } catch { return [] }
  })
  React.useEffect(() => {
    if (!historyKey) return
    try {
      if (messages.length) sessionStorage.setItem(historyKey, JSON.stringify(messages))
      else sessionStorage.removeItem(historyKey)
    } catch { /* In-memory history remains accessible when browser storage is full. */ }
  }, [historyKey, messages])
  const [pending, setPending] = React.useState<PendingAction | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [commandsMode, setCommandsMode] = React.useState(false)
  const [commandDraft, setCommandDraft] = React.useState("")
  const [heardCommand, setHeardCommand] = React.useState<string>()
  const commandInput = React.useRef<HTMLTextAreaElement>(null)
  const [recording, setRecording] = React.useState(false)
  const [transcribing, setTranscribing] = React.useState(false)
  const [browserListening, setBrowserListening] = React.useState(false)
  const [liveTranscript, setLiveTranscript] = React.useState("")
  const [browserDictationAvailable, setBrowserDictationAvailable] = React.useState(false)
  React.useEffect(() => {
    const capabilities = window as Window & { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }
    setBrowserDictationAvailable(Boolean(capabilities.SpeechRecognition || capabilities.webkitSpeechRecognition))
  }, [])
  const voicePreferences = useBrowserVoicePreferences(historyKey)
  const { current: readVoicePreferences } = voicePreferences
  const soundOn = voicePreferences.preferences.spoken
  const [engine, setEngine] = React.useState<EngineHealth | null>(null)
  const [engineError, setEngineError] = React.useState("")
  const [messageError, setMessageError] = React.useState("")
  const [tasks, setTasks] = React.useState<IslandTask[]>([])
  const [checking, setChecking] = React.useState(false)
  const [brainState, setBrainState] = React.useState<
    "idle" | "loading" | "ready" | "error"
  >("idle")
  const [brainProgress, setBrainProgress] = React.useState<BrowserProgress>({
    progress: 0,
    text: "",
  })
  const [brainError, setBrainError] = React.useState("")
  const [rag, setRag] = React.useState<RagStatus | null>(null)
  const [onlineVoice, setOnlineVoice] = React.useState<OnlineVoiceStatus | null>(
    null
  )

  // The engine answers only when Ollama has the preferred or fallback model
  // loaded. Health can be ok while the model is still missing.
  const engineAnswers = Boolean(
    engine?.ok &&
      (engine.ollama?.model_available || engine.ollama?.fallback_available)
  )

  const voiceSession = React.useRef<AbortController | null>(null)
  const stopCapture = React.useRef<(() => void) | null>(null)
  const recognitionRef = React.useRef<Recognition | null>(null)
  const audioRef = React.useRef<HTMLAudioElement | null>(null)
  const audioUrlRef = React.useRef("")
  const taskSequence = React.useRef(0)
  const healthChecked = React.useRef(false)
  const historyRef = React.useRef<HTMLDivElement | null>(null)
  const followLatest = React.useRef(true)
  const historySize = React.useRef({ width: 0, height: 0 })
  const readingPosition = React.useRef(0)
  const [showLatest, setShowLatest] = React.useState(false)
  const butler = React.useRef<ButlerContext | undefined>(undefined)
  const storeTurn = React.useRef<{ turn: ButlerTurn; prior: typeof lastOutcome } | null>(null)
  const confirming = React.useRef(false)
  const stateRef = React.useRef(state)
  const modeRef = React.useRef<"engine" | "browser">("engine")
  const preferBrowserRef = React.useRef(false)

  const [browserAvailable] = React.useState(browserBrainSupported)

  React.useEffect(() => {
    stateRef.current = state
  }, [state])

  React.useEffect(() => {
    setBrowserProgressListener((next) => {
      setBrainProgress(next)
      if (next.progress >= 1) setBrainState("ready")
    })
    return () => setBrowserProgressListener(null)
  }, [])

  const startBrowserBrain = React.useCallback(async () => {
    if (brainState === "loading" || brainState === "ready") return
    setBrainError("")
    setMessageError("")
    setBrainState("loading")
    try {
      await loadBrowserBrain()
      setBrainState("ready")
      modeRef.current = "browser"
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "The on-device model could not start."
      setBrainError(message)
      setBrainState("error")
      setMessageError(message)
    }
  }, [brainState])

  const beginTask = React.useCallback(
    (label: string, detail?: string) => {
      taskSequence.current += 1
      const id = `digi-task-${taskSequence.current}`
      setTasks((current) => [
        ...current,
        { id, label, detail, status: "running" as const },
      ])
      return id
    },
    []
  )

  const finishTask = React.useCallback(
    (id: string, status: "done" | "error", detail?: string) => {
      setTasks((current) =>
        current.map((task) =>
          task.id === id ? { ...task, status, detail: detail ?? task.detail } : task
        )
      )
    },
    []
  )

  const removeTask = React.useCallback((id: string) => {
    setTasks((current) => current.filter((task) => task.id !== id))
  }, [])

  const addAssistant = React.useCallback(
    (
      text: string,
      tone?: ChatEntry["tone"],
      sources?: ChatEntry["sources"]
    ) => {
      const clean = text.trim()
      if (!clean) return
      setMessages((current) => [
        ...current,
        {
          id: localId("reply"),
          role: "assistant",
          text: clean,
          tone,
          sources: sources?.length ? sources : undefined,
        },
      ])
    },
    []
  )

  const playBlob = React.useCallback(async (blob: Blob) => {
    const url = URL.createObjectURL(blob)
    audioUrlRef.current = url
    const audio = new Audio(url)
    audioRef.current = audio
    audio.onended = () => {
      if (audioUrlRef.current === url) {
        URL.revokeObjectURL(url)
        audioUrlRef.current = ""
      }
    }
    try {
      await audio.play()
    } catch (error) {
      URL.revokeObjectURL(url)
      if (audioUrlRef.current === url) audioUrlRef.current = ""
      throw error
    }
  }, [])

  const speakText = React.useCallback(
    async (text: string, localOnly = false) => {
      const clean = speechText(text)
      const preferences = readVoicePreferences()
      if (!preferences.spoken || !clean) return
      const language = preferences.language
      const stillCurrent = () => {
        const latest = readVoicePreferences()
        return latest.spoken && latest.language === language
      }
      if (audioRef.current) {
        audioRef.current.pause()
        audioRef.current = null
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current)
        audioUrlRef.current = ""
      }
      // Prefer the local engine on the owner's PC, then the free online voice,
      // then the browser's own speech synthesis.
      if (!localOnly && engine?.ok && engine.piper?.available) {
        try {
          // Let the local engine choose Hindi or English from the text itself.
          const result = await speak(clean, language)
          if (!stillCurrent()) return
          await playBlob(result.blob)
          return
        } catch {
          // Fall through to the online voice.
        }
      }
      if (!localOnly && onlineVoice?.tts !== false) {
        try {
          const result = await speakOnline(clean, language)
          if (!stillCurrent()) return
          await playBlob(result.blob)
          return
        } catch {
          // Fall through to the browser voice.
        }
      }
      if (stillCurrent() && typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel()
          const hindi = language === "hi" || (language === "auto" && speaksHindi(clean))
          const utterance = new SpeechSynthesisUtterance(clean)
          let voice = pickBrowserVoice(hindi, localOnly)
          // Many Windows PCs have no Hindi voice installed. For Latin-script
          // Hinglish, a male English voice sounds far better than the default
          // female voice; Devanagari still needs a real Hindi voice.
          if (!voice && language === "auto" && hindi && !isDevanagari(clean)) {
            voice = pickBrowserVoice(false, localOnly)
          }
          if (localOnly && !voice) return
          utterance.lang = voice?.lang || (hindi ? "hi-IN" : "en-GB")
          if (voice) utterance.voice = voice
          // A measured pace sounds like a butler rather than a fast robot.
          utterance.rate = 0.95
          utterance.pitch = 1
          window.speechSynthesis.speak(utterance)
        } catch {
          // A silent assistant is better than a blocked conversation.
        }
      }
    },
    [engine, onlineVoice, playBlob, readVoicePreferences]
  )

  const replyButler = React.useCallback((message: string, tone?: ChatEntry["tone"], entries?: string[]) => {
    addAssistant(message, tone, entries)
    void speakText(message)
  }, [addAssistant, speakText])

  const finishButlerAction = React.useCallback(async (turn: ButlerTurn, ok: boolean, failure?: string) => {
    if (!ok) {
      const language = turn.context.language
      const specific = /is sold by the|locked|already|negative|compatible|limit|nothing to undo|nothing to redo|insufficient|only .* left|exceeds|not enough/i.test(
        failure ?? ""
      )
      const issue = turn.request.category === "invoices" ? "invoice"
        : /stock has only|only .* in stock|insufficient|not enough/i.test(failure ?? "") ? "insufficientStock"
        : /quantity|compatible|measurement/i.test(failure ?? "") ? "quantity"
        : /discount/i.test(failure ?? "") ? "discount"
        : "missing"
      replyButler((specific || language === "en") && failure ? failure : butlerIssue(language, issue), "error")
      return
    }
    if (!(await waitForWorkspaceSave())) {
      replyButler(butlerIssue(turn.context.language, "database"), "error")
      return
    }
    butler.current = { ...turn.context, at: Date.now() }
    if (
      turn.action?.type === "newCart" ||
      turn.action?.type === "switchCart" ||
      turn.action?.type === "repeatOrder"
    ) {
      butler.current.cartId = stateRef.current.activeOrderId
    } else if (
      turn.action?.type === "cancelCart" &&
      turn.action.id === butler.current.cartId
    ) {
      butler.current.cartId = stateRef.current.activeOrderId
      butler.current.customerKey = undefined
      butler.current.cartProductId = undefined
      butler.current.lastAdd = undefined
    }
    if (turn.action?.type === "command" && turn.action.repeatable && turn.context.cartId) {
      butler.current.lastAdd = { cartId: turn.context.cartId, command: turn.action.command }
    }
    replyButler(turn.message, "success", turn.entries)
  }, [replyButler, waitForWorkspaceSave])

  const executeButlerAction = React.useCallback(async (turn: ButlerTurn, original?: string) => {
    const operation = turn.action
    if (!operation) return
    let result: { ok: boolean; message: string }
    try {
      switch (operation.type) {
        case "command": {
          const outcome = runCommand(operation.command, original)
          if (outcome.confirmation) {
            storeTurn.current = { turn, prior: outcome }
            replyButler(localize(turn.context.language, [
              outcome.reply, "Yeh discount lagane se pehle confirm kijiye, sir.", "यह छूट लगाने से पहले पुष्टि कीजिए, सर।",
            ]), "info")
            return
          }
          result = { ok: outcome.ok, message: outcome.reply }
          break
        }
        case "clearCart": result = clearCart(operation.id); break
        case "cancelCart": result = cancelOrder(operation.id); break
        case "undo": result = undoOrder(operation.id); break
        case "redo": result = redoOrder(operation.id); break
        case "holdCart": result = holdOrder(operation.id); break
        case "resumeCart": result = resumeOrder(operation.id); break
        case "pendingCart": result = markPending(operation.id); break
        case "readyCart": result = markReady(operation.id); break
        case "setPriority": result = setPriority(operation.id, operation.priority); break
        case "updateOrderCustomer": result = updateOrderCustomer(operation.id, operation.patch); break
        case "switchCart": result = switchOrder(operation.id); break
        case "newCart": result = createOrder(operation.name, operation.email, operation.phone, true); break
        case "newCustomer": result = registerCustomer(operation.name); break
        case "repeatOrder": result = repeatOrder(operation.id); break
        case "quantity":
          result = operation.quantity > 0
            ? setItemQuantity(operation.orderId, operation.itemId, operation.quantity)
            : removeItem(operation.orderId, operation.itemId)
          break
        case "discount": result = applyCartDiscount(operation.discount); break
        case "patchProduct": result = updateProduct(operation.id, operation.patch); break
        case "waste":
          result = transact(
            (s) =>
              wasteStock(
                s,
                operation.productId,
                operation.quantity,
                operation.reason,
                operation.unit,
                operation.batchCode
              ),
            turn.message
          )
          break
        case "batch":
          result = transact(
            (s) =>
              batchChange(s, operation.productId, {
                code: operation.code,
                quantity: operation.quantity,
                made: operation.made,
                expiry: operation.expiry,
                costPaise: operation.costPaise,
              }),
            turn.message
          )
          break
        case "shopTheme":
          setTheme(operation.theme)
          replyButler(turn.message, "success")
          return
        case "shopOwner":
          result = updateShop({ ownerName: operation.ownerName })
          break
        case "close": result = closeDay(operation.closing); break
        case "expense": result = recordExpense(operation.description, operation.amountPaise); break
        case "view":
          setView(operation.view)
          replyButler(turn.message, "success")
          return
        case "export":
          downloadFile(new Blob([JSON.stringify(operation.data, null, 2)], { type: "application/json" }), operation.name)
          replyButler(turn.message, "success")
          return
        case "paymentDraft":
        case "sendBill": {
          if (!/^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(operation.recipient)) throw new Error("Check the customer's email address.")
          const url = operation.type === "sendBill"
            ? invoiceGmailUrl(operation.invoice, stateRef.current.shop, operation.recipient)
            : "https://mail.google.com/mail/?" + new URLSearchParams({
              view: "cm", fs: "1", to: operation.recipient, su: operation.subject, body: operation.body,
            }).toString()
          const draft = window.open(url, "_blank")
          if (!draft) throw new Error("Allow pop-ups to open the Gmail draft.")
          draft.opener = null
          replyButler(turn.message, "success")
          return
        }
        case "invoiceFile": {
          const print = operation.print ? window.open("", "_blank") : null
          if (operation.print && !print) throw new Error("Allow pop-ups to open the print preview.")
          if (print) print.opener = null
          try {
            const pdf = await invoicePdf(operation.invoice, stateRef.current.shop)
            if (print) {
              pdf.autoPrint()
              const url = URL.createObjectURL(pdf.output("blob"))
              print.location.replace(url)
              setTimeout(() => URL.revokeObjectURL(url), 60_000)
            } else pdf.save(operation.invoice.number + "-copy.pdf")
          } catch (error) {
            print?.close()
            throw error
          }
          replyButler(turn.message, "success")
          return
        }
      }
    } catch (error) {
      result = { ok: false, message: error instanceof Error ? error.message : "" }
    }
    await finishButlerAction(turn, result.ok, result.message)
  }, [applyCartDiscount, cancelOrder, clearCart, closeDay, createOrder, finishButlerAction, holdOrder, markPending, markReady, recordExpense, redoOrder, registerCustomer, removeItem,
    repeatOrder, replyButler, resumeOrder, runCommand, setItemQuantity, setPriority, setTheme, setView, switchOrder, transact, undoOrder, updateOrderCustomer, updateProduct, updateShop])

  React.useEffect(() => {
    const waiting = storeTurn.current
    if (!waiting || storeConfirmation || !lastOutcome || lastOutcome === waiting.prior) return
    storeTurn.current = null
    if (lastOutcome.reply.startsWith("Action cancelled")) {
      replyButler(butlerIssue(waiting.turn.context.language, "cancelled"), "info")
    } else void finishButlerAction(waiting.turn, lastOutcome.ok, lastOutcome.reply)
  }, [finishButlerAction, lastOutcome, replyButler, storeConfirmation])

  React.useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return
    // Voice lists load asynchronously in some browsers; priming them means the
    // first reply can already pick the male butler voice.
    const load = () => window.speechSynthesis.getVoices()
    load()
    window.speechSynthesis.addEventListener("voiceschanged", load)
    return () => window.speechSynthesis.removeEventListener("voiceschanged", load)
  }, [])

  React.useLayoutEffect(() => {
    const history = historyRef.current
    if (history && followLatest.current) history.scrollTop = history.scrollHeight
  }, [messages, pending, messageError])

  React.useEffect(() => {
    const history = historyRef.current
    if (!history) return
    if (!followLatest.current) history.scrollTop = readingPosition.current
    const observer = new ResizeObserver(() => {
      historySize.current = {width: history.clientWidth,height:history.clientHeight}
      if (followLatest.current) history.scrollTop = history.scrollHeight
    })
    observer.observe(history)
    if (history.firstElementChild) observer.observe(history.firstElementChild)
    return () => observer.disconnect()
  }, [])

  const checkEngine = React.useCallback(async () => {
    setChecking(true)
    try {
      const next = await getEngineHealth()
      setEngine(next)
      setEngineError(next.ok ? "" : "The local engine is not ready.")
      const answers = Boolean(
        next.ok &&
          (next.ollama?.model_available || next.ollama?.fallback_available)
      )
      if (answers) preferBrowserRef.current = false
      modeRef.current = answers
        ? "engine"
        : browserBrainSupported()
          ? "browser"
          : "engine"
    } catch (error) {
      setEngine(null)
      setEngineError(
        error instanceof Error
          ? error.message
          : "Digi could not reach the local engine on this PC."
      )
      modeRef.current = browserBrainSupported() ? "browser" : "engine"
    } finally {
      setChecking(false)
    }
  }, [])

  React.useEffect(() => {
    if (healthChecked.current) return
    healthChecked.current = true
    // Without a pairing token the local engine cannot answer, so skip the
    // extra request to 127.0.0.1 on public deployments.
    if (!engineConfigured()) return
    const timer = window.setTimeout(() => void checkEngine(), 0)
    return () => window.clearTimeout(timer)
  }, [checkEngine])

  React.useEffect(() => {
    let cancelled = false
    void getRagStatus().then((status) => {
      if (!cancelled) setRag(status)
    })
    void getOnlineVoiceStatus().then((status) => {
      if (!cancelled) setOnlineVoice(status)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const cancelVoice = React.useCallback(() => {
    voiceSession.current?.abort()
    voiceSession.current = null
    stopCapture.current = null
    const recognition = recognitionRef.current
    recognitionRef.current = null
    recognition?.abort()
    setRecording(false)
    setBrowserListening(false)
    setLiveTranscript("")
    setTranscribing(false)
  }, [])
  React.useEffect(() => {
    function background() {
      if (document.hidden && (voiceSession.current || recognitionRef.current)) {
        cancelVoice()
        setMessageError("Voice input paused while the tab was hidden. Please record again.")
      }
    }
    document.addEventListener("visibilitychange", background)
    return () => document.removeEventListener("visibilitychange", background)
  }, [cancelVoice])

  const stopBrowserDictation = React.useCallback(() => {
    recognitionRef.current?.stop()
  }, [])

  React.useEffect(
    () => () => {
      voiceSession.current?.abort()
      const recognition = recognitionRef.current
      recognitionRef.current = null
      recognition?.abort()
      if (audioRef.current) audioRef.current.pause()
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current)
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel()
      }
    },
    []
  )

  const executeTool = React.useCallback(
    async (
      proposal: ToolProposal,
      confirmed: boolean,
      review?: WorkspaceReview<AppState>
    ): Promise<
      | { ok: true; result: Record<string, unknown> }
      | { ok: false; error: string; code?: string }
    > => {
      if (!isToolName(proposal.name)) {
        return {
          ok: false,
          error: "That action is not part of the approved shop tools.",
        }
      }
      const parsed = parseToolArguments(proposal.name, proposal.arguments)
      if (!parsed.ok) return { ok: false, error: parsed.error }
      const args = parsed.data as Record<string, unknown>
      const write = isWriteTool(proposal.name)
      if (write && (!confirmed || !review || !matchesWorkspaceReview(review, readWorkspaceStamp()))) {
        return { ok: false, error: "Shop records changed. Review this action again.", code: "revision_conflict" }
      }

      if (!shared) {
        if (isWriteTool(proposal.name)) {
          if (
            proposal.name === "create_delivery" ||
            proposal.name === "update_delivery_status"
          ) {
            return {
              ok: false,
              error:
                "Delivery tracking needs a signed-in shop workspace. Use the demo Invoices and Tracking screens for now.",
            }
          }
          const outcome = applyWriteTool(
            proposal.name,
            args,
            stateRef.current,
            new Date().toISOString()
          )
          if (!outcome.ok) {
            return {
              ok: false,
              error: outcome.error,
              code: outcome.code,
            }
          }
          adoptWorkspace(getWorkspaceRevision() + 1, outcome.state)
          if (!(await waitForWorkspaceSave())) {
            return {
              ok: false,
              error: "The change was applied in this tab, but saving could not be confirmed. Check Shop storage before retrying.",
              code: "storage",
            }
          }
          return { ok: true, result: outcome.result }
        }
        try {
          return {
            ok: true,
            result: runReadTool(proposal.name, args, {
              state: stateRef.current,
              deliveries: [],
            }),
          }
        } catch (error) {
          return {
            ok: false,
            error:
              error instanceof Error
                ? error.message
                : "The shop records could not be read.",
          }
        }
      }

      const gate = write && review
        ? await authorizeReviewedWrite(review, readWorkspaceStamp, waitForWorkspaceSave)
        : null
      if (gate && !gate.ok) {
        return {
          ok: false,
          error: gate.code === "storage"
            ? "The workspace has unsaved changes."
            : "Shop records changed. Review this action again.",
          code: gate.code,
        }
      }
      const response = await runTool({
        tool: proposal.name,
        arguments: args,
        confirmed,
        ...(gate?.ok && {
          expectedRevision: gate.expectedRevision,
          expectedOwner: gate.expectedOwner,
        }),
      })
      if (response.ok) {
        if (response.snapshot) {
          // Another local action may have edited the ledger while the server
          // was committing. Never replace those unsaved changes with its reply.
          const current = readWorkspaceStamp()
          if (review && (
            current.owner !== review.owner ||
            current.revision !== review.revision ||
            current.snapshot !== review.snapshot
          )) {
            return { ok: false, code: "storage", error: "The server saved the update, but this tab changed. Check the shop before retrying." }
          }
          adoptWorkspace(response.revision, response.snapshot)
        }
        return { ok: true, result: response.result }
      }
      return {
        ok: false,
        error: response.error,
        code: response.code,
      }
    },
    [adoptWorkspace, getWorkspaceRevision, readWorkspaceStamp, shared, waitForWorkspaceSave]
  )

  const reportResult = React.useCallback(
    (proposal: ToolProposal, ok: boolean, result: Record<string, unknown>, error?: string) => {
      if (modeRef.current === "engine") {
        void assistantResult({ proposalId: proposal.id, ok, result, error }).catch(() => undefined)
      }
    },
    []
  )

  const handleResponse = React.useCallback(
    async (response: AssistantResponse) => {
      if (response.type === "error") {
        addAssistant(response.message || "The local model could not answer.", "error")
        return
      }
      if (response.type === "tool_call" && response.proposal) {
        const proposal = response.proposal
        if (isSensitiveTool(proposal.name)) {
          const preview = describeProposal(proposal, stateRef.current)
          if (response.message) addAssistant(response.message)
          setPending({ proposal, preview, busy: false, review: stampReview() })
          if (soundOn) {
            void speakText(
              response.message ||
                preview.title ||
                "Please confirm this action before I change the shop."
            )
          }
          return
        }

        const task = beginTask(
          `Checking ${toolLabel(proposal.name)}`,
          "Shop records stay inside DigiVoice"
        )
        const outcome = await executeTool(proposal, false)
        finishTask(task, outcome.ok ? "done" : "error")
        const language = butler.current?.language ?? "hinglish"
        if (outcome.ok) {
          reportResult(proposal, true, outcome.result)
          const result = readToolResult(language, proposal.name, outcome.result)
          replyButler(result.message, "success", result.entries)
        } else {
          reportResult(proposal, false, {}, outcome.error)
          replyButler(outcome.error, "error")
        }
        return
      }

      addAssistant(response.message, undefined, response.sources)
      if (soundOn) void speakText(response.message)
    },
    [
      addAssistant,
      beginTask,
      executeTool,
      finishTask,
      replyButler,
      reportResult,
      soundOn,
      speakText,
      stampReview,
    ]
  )

  const planner = useVoicePlan(replyButler, {
    replyLocal: (message, tone) => { addAssistant(message, tone); void speakText(message, true) },
    voicePreferences,
    getPanelMode: () => commandsMode ? "commands" : "assistant",
    setPanelMode: mode => setCommandsMode(mode === "commands"),
  })
  const confirmRef = React.useRef<(ok:boolean)=>void>(()=>{})
  const pendingRef = React.useRef(pending)
  const storeConfRef = React.useRef(storeConfirmation)
  const plannerRef = React.useRef(planner)
  const askQueue = React.useRef(Promise.resolve())
  React.useLayoutEffect(() => {
    pendingRef.current = pending
    storeConfRef.current = storeConfirmation
    plannerRef.current = planner
  })
  const runAsk = React.useCallback(
    async (raw: string, via: "voice" | "typed" = "typed", spokenOriginal?: string) => {
      const display = raw.trim()
      if (!display) return
      const text = stripWakePhrase(display)
      const original = spokenOriginal ?? (display !== text ? display : undefined)
      const livePending = pendingRef.current
      const liveStoreConf = storeConfRef.current
      const livePlanner = plannerRef.current
      if (isWakeOnly(display) || !text) {
        if (livePending || liveStoreConf) {
          setMessageError("Confirm or cancel the pending action before asking something else.")
          return
        }
        setMessages((current) => [
          ...current,
          { id: localId("ask"), role: "user", text: display, via },
        ])
        replyButler(
          `Namaste! I'm Digi. Say "Hey Digi, add 2 kg rice" or ask about sales, stock, or bills.`,
          "info"
        )
        return
      }
      const approval = confirmationWord(text)
      if (livePending && approval !== undefined) {
        confirmRef.current(approval)
        return
      }
      if (liveStoreConf && approval !== undefined) {
        setMessages((current) => [
          ...current,
          { id: localId("ask"), role: "user", text: display, via },
        ])
        const outcome = await confirmAction(approval, liveStoreConf.tenders)
        if (outcome && !storeTurn.current) {
          if (outcome.ok && !(await waitForWorkspaceSave())) {
            replyButler("The change was applied in this tab, but saving could not be confirmed. Check Shop storage before retrying.", "error")
          } else {
            replyButler(outcome.reply, outcome.ok ? "success" : "info")
          }
        }
        return
      }
      if (livePending || liveStoreConf) {
        setMessageError("Confirm or cancel the pending action before asking something else.")
        return
      }
      if (livePlanner.working) return
      if (via === "typed" && (voiceSession.current || recognitionRef.current)) cancelVoice()
      setMessageError("")
      setMessages((current) => [
        ...current,
        { id: localId("ask"), role: "user", text: display, via },
      ])
      setBusy(true)
      const returnRequest = parseVoiceReturn(text)
      const advanceRequest = parseAdvanceReversal(text) || parseAdvanceApplication(text) || parseCustomerAdvance(text)
      if (livePlanner.proposal?.reversalReview || livePlanner.proposal?.applicationReview || livePlanner.proposal?.advanceReview || livePlanner.proposal?.csv ||
          livePlanner.proposal?.returnReview || advanceRequest || returnRequest || parseCsvReport(text)) {
        if (!livePlanner.proposal && currentButlerContext(butler.current, Date.now()).pending) {
          const message = advanceRequest ? "Answer the previous question before requesting an advance." : returnRequest ? "Answer the previous question before requesting a return." : "Answer the previous question before requesting a CSV."
          addAssistant(message, "info")
          void speakText(message, true)
        } else {
          await livePlanner.route(text, undefined, original ?? display)
        }
        setBusy(false)
        return
      }
      const examples = livePlanner.proposal ? undefined : voiceHelp(text, view, shared)
      if (examples) {
        const message = "Try these commands on this screen. Use your own order or invoice numbers."
        addAssistant(message + "\n\n" + examples.map(example => "• " + example).join("\n"), "info")
        void speakText("I listed commands you can try on this screen.", true)
        setBusy(false)
        return
      }
      const screenTarget = livePlanner.proposal ? undefined : parseVoiceScreen(text, view)
      if (screenTarget) {
        const replyScreen = (message: string, tone: ChatEntry["tone"]) => {
          addAssistant(message, tone)
          void speakText(message, true)
        }
        try {
          const context = currentButlerContext(butler.current, Date.now())
          if (context.pending) replyScreen("Answer the previous question before changing screens or tabs.", "info")
          else if ("error" in screenTarget) replyScreen(screenTarget.error, "info")
          else replyScreen(await onVoiceScreen(screenTarget), "success")
        } catch (error) {
          replyScreen(error instanceof Error ? error.message : "Could not verify the requested screen.", "error")
        } finally {
          setBusy(false)
        }
        return
      }
      if (!livePlanner.proposal && currentButlerContext(butler.current, Date.now()).pending && (namedCartAdd(text) || parseVoiceCatalogueEdit(text))) {
        addAssistant("Answer the previous question before changing a named cart or catalogue product.", "info")
        setBusy(false)
        return
      }
      const trackedDelivery = livePlanner.proposal ? undefined : parseTrackedDeliveryVoice(text)
      if (trackedDelivery) {
        const review = stampReview()
        try {
          if (currentButlerContext(butler.current, Date.now()).pending) {
            addAssistant("Answer the previous question before changing a tracked delivery.", "info")
          } else {
            const result = await prepareTrackedDelivery(trackedDelivery, shared, review)
            if (!matchesWorkspaceReview(review, readWorkspaceStamp())) {
              addAssistant("Shop records changed. Ask again to review the delivery.", "info")
            } else if ("proposal" in result) {
              modeRef.current = "browser"
              setPending({ proposal: result.proposal, preview: result.preview, busy: false, review })
              addAssistant("Review the exact delivery before confirming or cancelling.", "info")
            } else addAssistant(result.message, "info")
          }
        } catch {
          addAssistant("Could not check the tracked delivery. No change was sent.", "error")
        } finally {
          setBusy(false)
        }
        return
      }
      const deliveryStatus = livePlanner.proposal ? undefined : readOrderDeliveryStatus(text, stateRef.current)
      if (deliveryStatus) {
        const context = currentButlerContext(butler.current, Date.now())
        const language = butlerLanguage(text, context.language)
        const message = localize(language, context.pending ? [
          "Answer the previous question before checking a delivery.",
          "Delivery dekhne se pehle pichhle sawaal ka jawaab dein.",
          "डिलीवरी देखने से पहले पिछले सवाल का जवाब दें।",
        ] : deliveryStatus)
        addAssistant(message, "info")
        void speakText(message, true)
        setBusy(false)
        return
      }
      const invoiceNavigation = livePlanner.proposal ? null : parseInvoiceNavigation(text)
      if (invoiceNavigation) {
        try {
          if (currentButlerContext(butler.current, Date.now()).pending) {
            replyButler("Answer the previous question before opening an invoice.", "info")
          } else if (!invoiceNavigation.number) {
            replyButler("Give the full invoice number to open.", "info")
          } else {
            const number = await onOpenInvoice(invoiceNavigation.number)
            replyButler("Opened invoice " + number + ".", "info")
          }
        } catch (error) {
          replyButler(error instanceof Error ? error.message : "Could not open that invoice.", "error")
        } finally {
          setBusy(false)
        }
        return
      }
      const customerNavigation = livePlanner.proposal ? null : parseCustomerNavigation(text)
      if (customerNavigation) {
        // Customer names remain in this workspace; never use remote TTS here.
        const replyLocal = (message: string, tone: ChatEntry["tone"]) => {
          addAssistant(message, tone)
          void speakText(message, true)
        }
        try {
          if (currentButlerContext(butler.current, Date.now()).pending) {
            replyLocal("Answer the previous question before opening a customer profile.", "info")
          } else {
            const name = await onOpenCustomer(customerNavigation)
            replyLocal("Opened customer " + name + ".", "info")
          }
        } catch (error) {
          replyLocal(error instanceof Error ? error.message : "Could not open that customer profile.", "error")
        } finally {
          setBusy(false)
        }
        return
      }
      const invoiceStatus = livePlanner.proposal
        ? undefined
        : readStandaloneInvoiceStatus(text, stateRef.current)
      if (invoiceStatus) {
        const now = Date.now()
        const previous = currentButlerContext(butler.current, now)
        const language = butlerLanguage(text, previous.language)
        if (previous.pending) {
          // An invoice number is not the quantity/amount the earlier turn requested.
          replyButler(localize(language, [
            "Answer the previous question before looking up an invoice.",
            "Invoice dekhne se pehle pichhle sawaal ka jawaab dijiye.",
            "बिल देखने से पहले पिछले सवाल का जवाब दीजिए।",
          ]), "info")
        } else {
          butler.current = {
            ...previous,
            at: now,
            language,
            invoiceId: invoiceStatus.invoiceId,
            customerKey: invoiceStatus.customerKey,
          }
          replyButler(localize(language, invoiceStatus.text), "info")
        }
        setBusy(false)
        return
      }
      const customerReport = livePlanner.proposal
        ? null
        : resolveExactCustomerReport(text, stateRef.current)
      if (customerReport) {
        const previous = currentButlerContext(butler.current, Date.now())
        if (previous.pending) {
          replyButler(localize(butlerLanguage(text, previous.language), [
            "Answer the previous question before looking up a customer.",
            "Customer dekhne se pehle pichhle sawaal ka jawaab dijiye.",
            "ग्राहक का हिसाब देखने से पहले पिछले सवाल का जवाब दीजिए।",
          ]), "info")
        } else {
          replyButler(customerReport.message, "info")
        }
        setBusy(false)
        return
      }
      const command = parseCommand(text, {
        products: stateRef.current.products,
        orders: stateRef.current.orders,
        activeOrderId: stateRef.current.activeOrderId,
      })
      const combinedCart = /\b(?:new|create|open|start|make|banao|bana)\b.*\b(?:order|cart)\b.*\b(?:and|aur)\s+add\b/i.test(text)
      const direct = combinedCart || ["CREATE_PRODUCT", "SHOW_SECTION", "LIST_PRODUCTS"].includes(command.intent)
      const hasButlerPending = Boolean(butler.current?.pending)
      if (!hasButlerPending && await livePlanner.route(text, command, original ?? display)) {
        setBusy(false)
        return
      }
      if(compoundRequest(text)&&!combinedCart&&!command.items?.length&&!/upi|cash|credit|udhaar/i.test(text)){
        replyButler("Please give one action at a time or configure the voice planner for this sequence.","info")
        setBusy(false)
        return
      }
      let turn: ButlerTurn | null
      try {
        const answer=businessAnswer(text,stateRef.current)
        if(answer){replyButler(answer.text,"info",answer.entries);setBusy(false);return}
        try{
          const checkout=splitRequest(text,stateRef.current)
          if(checkout){
            requestConfirmation("GENERATE_INVOICE",checkout.order.id,undefined,checkout.tenders)
            replyButler("Review the amounts for "+checkout.order.customerName+" and confirm checkout.","info")
            setBusy(false)
            return
          }
        }catch(e){replyButler((e as Error).message,"error");setBusy(false);return}
        turn = direct ? null : planButlerTurn(text, stateRef.current, butler.current)
        if (turn) {
          butler.current = turn.action || turn.proposal
            ? { ...turn.context, cartProductId: butler.current?.cartProductId, productId: butler.current?.productId }
            : turn.context
          if (turn.proposal || turn.confirmation) {
            const language = turn.context.language
            const preview = turn.proposal ? describeProposal(turn.proposal, stateRef.current) : {
              title: turn.confirmation ?? turn.message,
              description: "",
              details: [],
              confirmLabel: localize(language, ["Confirm", "Confirm karein", "पुष्टि करें"]),
              destructive: ["clearCart", "cancelCart", "deleteProduct", "reconcile"].includes(turn.request.intent),
            }
            const record = { preview, busy: false, review: stampReview() }
            setPending(turn.proposal ? { ...record, proposal: turn.proposal, turn } : { ...record, turn })
            replyButler(turn.confirmation ?? turn.message, "info")
          } else if (turn.action) await executeButlerAction(turn, text)
          else replyButler(turn.message, turn.tone, turn.entries)
          setBusy(false)
          return
        }
      } catch {
        replyButler(butlerIssue(butler.current?.language ?? "hinglish", "database"), "error")
        setBusy(false)
        return
      }
      if (butler.current) butler.current.language = butlerLanguage(text, butler.current.language)
      else butler.current = { at: Date.now(), language: butlerLanguage(text) }
      // Cart and workflow commands are deterministic: route them through the
      // parser and executor before any model or RAG.
      // Stock, payment, bill and task phrases keep their existing write-proposal
      // path even when they contain words like "add".
      const shopWrite = resolveBrowserWrite(text, stateRef.current)
      if (
        direct || (!shopWrite && CART_COMMAND_INTENTS.has(command.intent) && command.confidence >= 0.75)
      ) {
        const outcome = runCommand(text, original)
        if (outcome.ok) {
          const lastProductId = command.items?.at(-1)?.productId ?? command.productId
          if (lastProductId) butler.current.cartProductId = lastProductId
          if (outcome.orderId) butler.current.cartId = outcome.orderId
        }
        if (outcome.ok && !(await waitForWorkspaceSave())) {
          replyButler(butlerIssue(butler.current.language, "database"), "error")
        } else if (outcome.ok) {
          addAssistant(outcome.reply)
          if (soundOn) void speakText(outcome.reply)
        } else if (outcome.confirmation) {
          // The store shows its confirmation card; keep the chat entry neutral.
          addAssistant(outcome.reply, "info")
          if (soundOn) void speakText(outcome.reply)
        } else {
          const errorReply = outcome.reply || "I couldn't do that in the current cart."
          addAssistant(errorReply, "error")
          if (soundOn) void speakText(errorReply)
        }
        setBusy(false)
        return
      }
      // A priority command that cannot find its order must ask which one
      // instead of falling through to grounded records and answering
      // something unrelated.
      if (
        !shopWrite &&
        command.priority &&
        command.intent === "NEEDS_CLARIFICATION"
      ) {
        const reply =
          command.message ??
          "Which order should I mark urgent? Say the customer's name."
        addAssistant(reply, "info")
        if (soundOn) void speakText(reply)
        setBusy(false)
        return
      }
      if (commandsMode) {
        replyButler(command.message ?? "I couldn't match that to a shop command. No records changed. Try naming the action and the exact product, customer, or cart.", "info")
        setBusy(false)
        return
      }
      const useLocalPath = !engineAnswers || preferBrowserRef.current
      modeRef.current = useLocalPath ? "browser" : "engine"
      const task = beginTask(
        "Digi is thinking",
        useLocalPath ? "Grounded shop records" : "Local Qwen on this PC"
      )
      // Deterministic shop answers first, then the server-side grounded reader,
      // then the optional on-device model. The local engine keeps its full tool
      // path when it is actually available.
      const runGrounded = async () => {
        modeRef.current = "browser"
        preferBrowserRef.current = true
        const local = resolveBrowserLocal(text, stateRef.current)
        if (local) {
          await handleResponse(local)
          return
        }
        const grounded = await ragTurn({
          transcript: text,
          state: stateRef.current,
          shared,
        })
        if (grounded) {
          if (grounded.model) {
            setRag({ configured: true, model: grounded.model })
          }
          await handleResponse(grounded)
          return
        }
        // With no server reader and no loaded model, say plainly why free-form
        // answers are missing instead of repeating a capability list.
        if (!browserBrainReady() && rag?.configured === false) {
          setBrainState("idle")
          await handleResponse(
            {
              type: "message",
              message: setupMessage(text),
              model: "shop records",
            }
          )
          return
        }
        const fallback = await browserTurn({
          transcript: text,
          state: stateRef.current,
          shared,
        })
        setBrainState(browserBrainReady() ? "ready" : "idle")
        await handleResponse(fallback)
      }
      try {
        if (useLocalPath) {
          await runGrounded()
        } else {
          try {
            const response = await assistantTurn({
              transcript: text,
              shopName: stateRef.current.shop.name,
            })
            if (response.type === "error") {
              await runGrounded()
            } else {
              await handleResponse(guardBrowserReply(text, response))
            }
          } catch (engineFailure) {
            // The server-side reader does not need WebGPU, so every browser can
            // still get a grounded answer when the local engine is offline.
            void engineFailure
            await runGrounded()
          }
        }
        finishTask(task, "done")
      } catch (error) {
        finishTask(task, "error")
        const message =
          error instanceof Error
            ? error.message
            : "Digi could not answer."
        setMessageError(message)
        addAssistant(message, "error")
        if (modeRef.current === "browser") {
          setBrainError(message)
          setBrainState("error")
        } else if (error instanceof EngineError) {
          setEngineError(message)
        }
      } finally {
        setBusy(false)
      }
    },
    [
      addAssistant,
      beginTask,
      cancelVoice,
      confirmAction,
      engineAnswers,
      executeButlerAction,
      finishTask,
      stampReview,
      commandsMode,
      handleResponse,
      onOpenInvoice,
      onOpenCustomer,
      onVoiceScreen,
      readWorkspaceStamp,
      view,
      rag,
      replyButler,
      requestConfirmation,
      runCommand,
      waitForWorkspaceSave,
      shared,
      soundOn,
      speakText,
    ]
  )

  const ask = React.useCallback(
    (raw: string, via: "voice" | "typed" = "typed", spokenOriginal?: string) => {
      const next = askQueue.current.then(
        () => runAsk(raw, via, spokenOriginal),
        () => runAsk(raw, via, spokenOriginal)
      )
      askQueue.current = next
      return next
    },
    [runAsk]
  )

  const askRef = React.useRef(ask)
  React.useLayoutEffect(() => { askRef.current = ask }, [ask])
  const deliverTranscript = React.useCallback((text: string) => {
    if (!commandsMode) return askRef.current(text, "voice")
    if (text.length > 512) {
      setMessageError("That recording was too long for one command. Nothing ran. Try a shorter instruction.")
      return
    }
    setHeardCommand(text)
    setCommandDraft(text)
  }, [commandsMode])
  React.useEffect(() => {
    if (commandsMode && !recording && !browserListening && !transcribing && heardCommand)
      commandInput.current?.focus()
  }, [commandsMode, recording, browserListening, transcribing, heardCommand])

  const preferDevice = React.useRef(false)
  const retryDevice = React.useRef<() => void>(() => {})
  const startBrowserDictation = React.useCallback(() => {
    if (browserListening) {
      stopBrowserDictation()
      return
    }
    const browser = window as Window & {
      SpeechRecognition?: new () => Recognition
      webkitSpeechRecognition?: new () => Recognition
    }
    const Engine = browser.SpeechRecognition ?? browser.webkitSpeechRecognition
    if (!Engine) {
      setMessageError(
        "This browser has no speech recognizer. Type your command or question below."
      )
      return
    }
    if (voiceSession.current || recognitionRef.current) return
    const session = new Engine()
    session.lang = "en-IN"
    // One utterance per interaction. Interim captions are never actionable.
    session.continuous = false
    session.interimResults = true
    let heardInterim = false
    const finishListening = () => {
      recognitionRef.current = null
      setBrowserListening(false)
      setLiveTranscript("")
    }
    session.onresult = (event) => {
      if (recognitionRef.current !== session) return
      const rows = Array.from(event.results)
      const text = rows.map(result => result[0]?.transcript ?? "").join(" ").trim()
      // Result lists revise and sometimes remove partial words. Replace rather
      // than append so a provisional quantity can never survive a correction.
      if (!rows.length || rows.some(row => row.isFinal !== true)) {
        if (text) heardInterim = true
        setLiveTranscript(text.length > 512 ? text.slice(0, 512) + "…" : text)
        return
      }
      if (!text) return
      finishListening()
      if (text.length > 512) {
        setMessageError("That recording was too long for one command. Nothing ran. Try a shorter instruction.")
        return
      }
      void deliverTranscript(text)
    }
    session.onerror = ({ error }) => {
      if (recognitionRef.current !== session) return
      finishListening()
      if (["network","service-not-allowed","language-not-supported"].includes(error) && !document.hidden && typeof MediaRecorder !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function") {
        preferDevice.current = true
        retryDevice.current()
        return
      }
      setMessageError(error === "not-allowed" ? "Allow microphone access in your browser, then try again." : "Dictation failed. Check your microphone and try again.")
    }
    session.onend = () => {
      if (recognitionRef.current !== session) return
      finishListening()
      if (heardInterim) setMessageError("Dictation ended before the words were final. Nothing ran. Try again or type the command.")
    }
    try {
      recognitionRef.current = session
      setLiveTranscript("")
      setBrowserListening(true)
      session.start()
      setMessageError("")
    } catch {
      finishListening()
      setMessageError("Browser dictation could not start. Check microphone permissions.")
    }
  }, [deliverTranscript, browserListening, stopBrowserDictation])

  const toggleRecording = React.useCallback(async () => {
    if (transcribing) return
    if (voiceSession.current) {
      stopCapture.current?.()
      return
    }
    if (browserListening) {
      stopBrowserDictation()
      return
    }
    setMessageError("")

    // Prefer the local engine, then the free online Whisper route, then the
    // browser recognizer. This keeps voice input working for public visitors.
    const localWhisper = Boolean(engine?.ok && engine.whisper?.available)
    const browser = window as Window & { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }
    const provider = speechProvider(localWhisper, !!onlineVoice?.stt, preferDevice.current || !(browser.SpeechRecognition ?? browser.webkitSpeechRecognition))
    if (provider === "browser") {
      startBrowserDictation()
      return
    }

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setMessageError(
        "This browser cannot record audio for transcription. Try browser dictation or type your command below."
      )
      return
    }
    const controller = new AbortController()
    voiceSession.current = controller
    const { signal } = controller
    let task: string | undefined
    try {
      const capture = await captureCommand(signal, stop => {
        stopCapture.current = stop
        setRecording(true)
      })
      signal.throwIfAborted()
      setRecording(false)
      setTranscribing(true)
      task = beginTask("Transcribing your voice", provider + " Whisper")
      const words = await recognizeRecording(capture, provider, signal, setMessageError)
      signal.throwIfAborted()
      finishTask(task,"done")
      task = undefined
      setMessageError("")
      await deliverTranscript(words)
    } catch(error) {
      if (task) finishTask(task,"error")
      if (!signal.aborted) setMessageError(error instanceof DOMException ? recordingError(error) : error instanceof Error ? error.message : recordingError(error))
    } finally {
      if (voiceSession.current === controller) {
        voiceSession.current = null
        stopCapture.current = null
        setRecording(false)
        setTranscribing(false)
      }
    }
  }, [transcribing,browserListening,stopBrowserDictation,engine,onlineVoice,startBrowserDictation,beginTask,finishTask,deliverTranscript])

  React.useLayoutEffect(() => {
    retryDevice.current = () => void toggleRecording()
  }, [toggleRecording])

  const confirmPending = React.useCallback(
    async (ok: boolean) => {
      if (!pending || pending.busy || confirming.current) return
      const { proposal, turn, review } = pending
      setMessageError("")
      if (turn) {
        const { language } = turn.context
        if (!ok) {
          setPending(null)
          replyButler(butlerIssue(language, "cancelled"), "info")
          return
        }
        if (!matchesWorkspaceReview(review, readWorkspaceStamp())) {
          setPending(null)
          replyButler(butlerIssue(language, "conflict"), "info")
          return
        }
        confirming.current = true
        setPending(current => current ? { ...current, busy: true } : current)
        try {
          if (proposal) {
            const outcome = await executeTool(proposal, true, review)
            if (outcome.ok) {
              butler.current = {
                ...turn.context,
                at: Date.now(),
                invoiceId: typeof outcome.result.invoiceId === "string" ? outcome.result.invoiceId : turn.context.invoiceId,
                ...(proposal.name === "generate_bill" && {cartId:undefined,cartProductId:undefined,customerKey:undefined,lastAdd:undefined}),
              }
              replyButler(toolResult(language, proposal.name, outcome.result) ?? turn.message, "success")
            } else {
              const issue = outcome.code === "revision_conflict" ? "conflict"
                : outcome.code === "storage" ? "database"
                : outcome.code === "unauthorized" ? "unauthorized"
                : proposal.name === "record_customer_payment" ? "payment"
                : proposal.name === "generate_bill" ? "invoice" : "insufficientStock"
              replyButler(butlerIssue(language, issue), "error")
            }
          } else await executeButlerAction(turn)
        } catch {
          replyButler(butlerIssue(language, "network"), "error")
        } finally {
          confirming.current = false
          setPending(null)
        }
        return
      }
      if (!proposal) return
      const privateTracking = proposal.id.startsWith("tracked-delivery-")
      const respond = (message: string, tone: ChatEntry["tone"]) => {
        if (!privateTracking) return replyButler(message, tone)
        addAssistant(message, tone)
        void speakText(message, true)
      }
      const language = butler.current?.language ?? "hinglish"
      if (!ok) {
        setPending(null)
        reportResult(proposal, false, {}, "The shop owner cancelled the action.")
        respond(butlerIssue(language, "cancelled"), "info")
        return
      }

      confirming.current = true
      setPending(current => current ? { ...current, busy: true } : current)
      const task = beginTask("Updating your shop", "Confirmed by the owner")
      try {
        const outcome = await executeTool(proposal, true, review)
        finishTask(task, outcome.ok ? "done" : "error")
        if (outcome.ok) {
          reportResult(proposal, true, outcome.result)
          respond(toolResult(language, proposal.name, outcome.result) ?? localResult(proposal.name, outcome.result), "success")
        } else {
          const issue = outcome.code === "revision_conflict" ? "conflict"
            : outcome.code === "storage" ? "database"
            : outcome.code === "unauthorized" ? "unauthorized"
            : proposal.name === "record_customer_payment" ? "payment"
            : proposal.name === "generate_bill" ? "invoice" : undefined
          reportResult(proposal, false, {}, outcome.error)
          respond(issue ? butlerIssue(language, issue) : outcome.error, "error")
        }
      } catch {
        finishTask(task, "error")
        respond(butlerIssue(language, "network"), "error")
      } finally {
        confirming.current = false
        setPending(null)
      }
    },
    [addAssistant, beginTask, executeButlerAction, executeTool, finishTask, readWorkspaceStamp, pending, replyButler, reportResult, speakText]
  )

  React.useLayoutEffect(()=>{confirmRef.current=confirmPending},[confirmPending])
  const newConversation = React.useCallback(async () => {
    planner.reset()
    cancelVoice()
    setPending(null)
    followLatest.current = true
    setShowLatest(false)
    setMessages([])
    setCommandDraft("")
    setHeardCommand(undefined)
    setMessageError("")
    butler.current = undefined
    storeTurn.current = null
    resetBrowserBrain()
    try {
      await resetAssistant()
    } catch {
      // The local conversation will also reset when the engine restarts.
    }
  }, [cancelVoice,planner])

  const onlineReady = Boolean(
    planner.enabled || rag?.configured || onlineVoice?.stt || onlineVoice?.tts
  )
  React.useEffect(() => {
    if (!soundOn) {
      audioRef.current?.pause()
      if ("speechSynthesis" in window) window.speechSynthesis.cancel()
    }
  }, [soundOn])
  const statusDot =
    engine?.ok || onlineReady
      ? "bg-emerald-500"
      : engineError
        ? "bg-amber-500"
        : "bg-muted-foreground/40"

  const hasPendingReview = Boolean(pending || storeConfirmation || planner.proposal)
  const modeLocked = busy || planner.working || recording || browserListening || transcribing
  const microphone = (
    <button
      aria-label={transcribing ? "Transcribing your question" : commandsMode ? "Record a shop command" : "Record a question for Digi"}
      className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground outline-hidden sm:size-8 hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-60"
      disabled={transcribing || busy || planner.working || pending?.busy}
      title={`Transcriptions this session: ${voiceStats.succeeded} succeeded, ${voiceStats.failed} failed, ${voiceStats.retries} retries`}
      onClick={() => void toggleRecording()}
      type="button"
    >
      {transcribing ? <Loader2 className="size-4 animate-spin" /> : <Mic className="size-4" />}
    </button>
  )

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col gap-2 sm:gap-3.5">
      <div className="flex items-start justify-between gap-2 sm:gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="relative flex size-2">
              {engine?.ok || onlineReady ? (
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500/50" />
              ) : null}
              <span className={cn("relative inline-flex size-2 rounded-full", statusDot)} />
            </span>
            <h2 className="font-display text-[19px] tracking-tight">Digi</h2>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            aria-label={soundOn ? "Mute spoken replies" : "Unmute spoken replies"}
            className="flex size-11 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition hover:text-foreground sm:size-7"
            onClick={() => {
              try {
                voicePreferences.update({ spoken: !readVoicePreferences().spoken })
              } catch {
                setMessageError("Voice preferences could not be saved in this browser.")
              }
            }}
            type="button"
          >
            {soundOn ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}
          </button>
          <button
            aria-label="Start a new Digi conversation"
            className="flex size-11 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition hover:text-foreground sm:size-7"
            onClick={() => void newConversation()}
            title="New conversation"
            type="button"
          >
            <RefreshCw className="size-3.5" />
          </button>
          <button
            aria-label="Close Digi"
            className="flex size-11 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition hover:text-foreground sm:size-7"
            onClick={onClose}
            type="button"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      <div role="group" aria-label="Digi input mode" className="grid shrink-0 grid-cols-2 gap-1 rounded-xl border border-border p-1">
        {([["Assistant", false], ["Commands", true]] as const).map(([label, isCommands]) => (
          <button
            key={label}
            type="button"
            aria-pressed={commandsMode === isCommands}
            disabled={modeLocked || hasPendingReview}
            className={cn("min-h-11 rounded-lg px-2 py-1.5 text-xs focus-visible:ring-2 sm:min-h-0 disabled:opacity-60", commandsMode === isCommands && "bg-primary text-primary-foreground")}
            onClick={() => { setCommandsMode(isCommands); setMessageError("") }}
          >
            {label}
          </button>
        ))}
      </div>
      {browserDictationAvailable && Boolean(onlineVoice?.stt || (engine?.ok && engine.whisper?.available)) && !modeLocked ? (
        <button type="button" className="min-h-9 w-fit shrink-0 rounded-lg px-2 text-xs font-medium underline underline-offset-4 hover:text-primary-text focus-visible:ring-2 disabled:opacity-60"
          disabled={pending?.busy}
          title="Shows partial words while you speak. Your browser may process audio online."
          onClick={startBrowserDictation}>
          Use live dictation
        </button>
      ) : null}
      <div className="relative flex min-h-0 flex-1 flex-col gap-3">
          <div
            ref={historyRef}
            onClickCapture={event => {
              if (event.target instanceof Element && event.target.closest("summary")) {
                followLatest.current = false
                setShowLatest(true)
              }
            }}
            role="log"
            aria-label="Conversation history"
            tabIndex={0}
            className="min-h-0 flex-1 touch-pan-y overflow-x-hidden overflow-y-auto overscroll-contain [overflow-wrap:anywhere]"
            onScroll={event => {
              const element = event.currentTarget
              // Reflow can dispatch a scroll before ResizeObserver sees the new viewport.
              if (followLatest.current && (element.clientWidth !== historySize.current.width ||
                element.clientHeight !== historySize.current.height)) return
              readingPosition.current = element.scrollTop
              followLatest.current = element.scrollHeight - element.scrollTop - element.clientHeight <= 48
              setShowLatest(!followLatest.current)
            }}
          >
          <div className="flex flex-col gap-3">
          {tasks.length ? (
            <StatusIsland
              className="w-full"
              dismissAfter={3200}
              onDismiss={removeTask}
              tasks={tasks}
            />
          ) : null}

          {commandsMode ? null : engine && engineAnswers ? (
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
              <span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-card/60 px-2 py-1">
                <Server className="size-3" />
                {engine.model}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-card/60 px-2 py-1">
                <Mic className="size-3" />
                {engine.whisper.available ? engine.whisper.model : "browser STT"}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-card/60 px-2 py-1">
                <Volume2 className="size-3" />
                {engine.piper.available ? "Piper" : "browser voice"}
              </span>
            </div>
          ) : browserAvailable &&
            (!rag?.configured || brainState !== "idle") ? (
            <div className="rounded-[18px] border border-border/70 bg-card/70 p-3">
              <div className="flex items-start gap-2">
                <Bot className="mt-0.5 size-4 shrink-0 text-primary-text" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium text-xs">
                      {brainState === "ready"
                        ? "On-device AI ready"
                        : rag?.configured
                          ? "Optional on-device AI"
                          : "Free-form answers not set up"}
                    </p>
                    <div className="flex shrink-0 items-center gap-1">
                      {rag?.configured ? (
                        <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-semibold text-[9px] text-emerald-700 dark:text-emerald-300">
                          Groq free
                        </span>
                      ) : null}
                      <span className="rounded-full border border-border/70 bg-background/60 px-2 py-0.5 font-semibold text-[9px] text-muted-foreground">
                        WebGPU
                      </span>
                    </div>
                  </div>
                  {brainState === "ready" ? (
                    <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      Qwen runs inside this browser. Answers are grounded in this
                      shop, and every change still needs confirmation.
                    </p>
                  ) : brainState === "loading" ? (
                    <>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                        {brainProgress.text || "Preparing the on-device model…"}
                      </p>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-primary transition-all"
                          style={{
                            width: `${Math.round(
                              Math.max(0.02, brainProgress.progress) * 100
                            )}%`,
                          }}
                        />
                      </div>
                      <p className="mt-1 text-[10px] text-muted-foreground/80">
                        {Math.round(brainProgress.progress * 100)}% · downloaded
                        once, then kept in this browser
                      </p>
                    </>
                  ) : brainState === "error" ? (
                    <>
                      <p className="mt-1 text-[11px] leading-relaxed text-red-700 dark:text-red-300">
                        {brainError || "The on-device model could not start."}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <button
                          className="inline-flex h-7 items-center gap-1 rounded-full border border-border px-2.5 font-semibold text-[10px]"
                          onClick={() => {
                            retryBrowserBrain()
                            setBrainState("idle")
                            setBrainError("")
                            void startBrowserBrain()
                          }}
                          type="button"
                        >
                          <RefreshCw className="size-3" />
                          Retry
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                        {rag?.configured
                          ? "Free-form questions already use the server's grounded Groq reader. This on-device model is an optional offline fallback."
                          : "Questions outside the instant counters need a free Groq key on the server or this on-device model. The model downloads about 400 MB once, then stays cached."}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <button
                          className="inline-flex h-7 items-center gap-1 rounded-full bg-primary px-2.5 font-semibold text-[10px] text-primary-foreground"
                          onClick={() => void startBrowserBrain()}
                          type="button"
                        >
                          <Sparkles className="size-3" />
                          Load on-device AI
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          ) : !engineConfigured() && !rag?.configured ? (
            <div className="rounded-[18px] border border-amber-200 bg-amber-50/80 p-3 text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
              <div className="flex items-start gap-2">
                <Server className="mt-0.5 size-4 shrink-0" />
                <div>
                  <p className="font-medium text-xs">Add a free Groq key</p>
                  <p className="mt-1 text-[11px] leading-relaxed opacity-80">
                    This browser has no WebGPU, so free-form questions need the
                    server reader. Add{" "}
                    <code className="rounded bg-black/10 px-1 dark:bg-white/10">
                      GROQ_API_KEY
                    </code>{" "}
                    to the web app. Instant sales, stock, dues, pending orders
                    and bills already answer from your records. The local engine
                    is an alternative: pair{" "}
                    <code className="rounded bg-black/10 px-1 dark:bg-white/10">
                      NEXT_PUBLIC_DIGI_ENGINE_TOKEN
                    </code>{" "}
                    with{" "}
                    <code className="rounded bg-black/10 px-1 dark:bg-white/10">
                      DIGI_ENGINE_TOKEN
                    </code>{" "}
                    in{" "}
                    <code className="rounded bg-black/10 px-1 dark:bg-white/10">
                      local-engine/.env
                    </code>
                    .
                  </p>
                </div>
              </div>
            </div>
          ) : engine?.ok && !rag?.configured ? (
            <div className="rounded-[18px] border border-amber-200 bg-amber-50/80 p-3 text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
              <div className="flex items-start gap-2">
                <Server className="mt-0.5 size-4 shrink-0" />
                <div>
                  <p className="font-medium text-xs">Local model not loaded</p>
                  <p className="mt-1 text-[11px] leading-relaxed opacity-80">
                    The engine is running, but Ollama does not have{" "}
                    <code className="rounded bg-black/10 px-1 dark:bg-white/10">
                      {engine.model}
                    </code>{" "}
                    yet. Pull it once with{" "}
                    <code className="rounded bg-black/10 px-1 dark:bg-white/10">
                      ollama pull {engine.model}
                    </code>
                    . This browser has no WebGPU fallback.
                  </p>
                  <button
                    className="mt-2 inline-flex h-7 items-center gap-1 rounded-full border border-current/20 px-2.5 font-semibold text-[10px]"
                    onClick={() => void checkEngine()}
                    type="button"
                  >
                    <RefreshCw className={cn("size-3", checking && "animate-spin")} />
                    Retry
                  </button>
                </div>
              </div>
            </div>
          ) : engineError && !rag?.configured ? (
            <div className="rounded-[18px] border border-amber-200 bg-amber-50/80 p-3 text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
              <div className="flex items-start gap-2">
                <WifiOff className="mt-0.5 size-4 shrink-0" />
                <div className="min-w-0">
                  <p className="font-medium text-xs">Local engine not reachable</p>
                  <p className="mt-1 text-[11px] leading-relaxed opacity-80">
                    {engineError}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed opacity-80">
                    On this PC run <code className="rounded bg-black/10 px-1 dark:bg-white/10">local-engine/start.ps1</code>, then allow Local Network Access if the browser asks.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <button
                      className="inline-flex h-7 items-center gap-1 rounded-full border border-current/20 px-2.5 font-semibold text-[10px]"
                      onClick={() => void checkEngine()}
                      type="button"
                    >
                      <RefreshCw className={cn("size-3", checking && "animate-spin")} />
                      Retry
                    </button>
                    <button
                      className="inline-flex h-7 items-center gap-1 rounded-full border border-current/20 px-2.5 font-semibold text-[10px]"
                      onClick={startBrowserDictation}
                      type="button"
                    >
                      <Mic className="size-3" />
                      Browser dictation
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          <div className="flex flex-col gap-2.5">
            {messages.length === 0 && !pending && !commandsMode ? (
              <div className="rounded-[22px] border border-border/70 bg-card/70 p-3.5">
                <div className="flex items-center gap-2">
                  <span className="flex size-8 items-center justify-center rounded-xl bg-primary text-primary-foreground">
                    <Sparkles className="size-4" />
                  </span>
                  <div>
                    <p className="font-medium text-sm">Namaste, {state.shop.ownerName || "ji"}. I&apos;m Digi.</p>
                    <p className="text-[11px] text-muted-foreground">
                      Boliye — &ldquo;Hey Digi, add 2 kg rice&rdquo;, sales, stock, ya bill.
                    </p>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-1.5">
                  {QUICK_PROMPTS.map((prompt) => (
                    <button
                      className="rounded-xl border border-border/70 bg-background/70 px-2.5 py-2 text-left text-[11px] leading-snug text-muted-foreground transition hover:border-ring hover:text-foreground"
                      key={prompt.label}
                      onClick={() => void ask(prompt.text)}
                      type="button"
                    >
                      {prompt.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {messages.map((message) => (
              <div
                className={cn(
                  "flex gap-2",
                  message.role === "user" ? "flex-row-reverse" : "flex-row"
                )}
                key={message.id}
              >
                <span
                  className={cn(
                    "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold",
                    message.role === "assistant"
                      ? "bg-primary/10 text-primary-text"
                      : "bg-muted text-muted-foreground"
                  )}
                >
                  {message.role === "assistant" ? <Sparkles className="size-3" /> : "You"}
                </span>
                <div
                  className={cn(
                    "max-w-[84%] rounded-[16px] px-3 py-2 text-[12px] leading-relaxed whitespace-pre-line",
                    message.role === "user"
                      ? "bg-primary text-primary-foreground"
                      : message.tone === "error"
                        ? "border border-red-200 bg-red-50/80 text-red-950 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-100"
                        : message.tone === "success"
                          ? "border border-emerald-200 bg-emerald-50/80 text-emerald-950 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100"
                          : "border border-border/70 bg-card/75 text-foreground"
                  )}
                >
                  {message.via === "voice" ? (
                    <span className="mb-1 flex items-center gap-1 text-[9px] font-semibold uppercase tracking-[0.14em] opacity-70">
                      <Mic className="size-2.5" />
                      Heard
                    </span>
                  ) : null}
                  {message.text}
                  {message.sources?.length ? (
                    <details className="mt-1.5 border-t border-current/10 pt-1.5 text-[10px] opacity-75">
                      <summary className="cursor-pointer select-none font-semibold uppercase tracking-[0.12em]">
                        Records used
                      </summary>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4">
                        {message.sources.map((source, index) => (
                          <li key={`${source}-${index}`}>{source}</li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </div>
              </div>
            ))}

            {planner.working && <p role="status" className="text-xs">Checking shop actions…</p>}
            {planner.proposal && (
              <section className="shrink-0 rounded-xl border bg-card p-3 text-xs" aria-label="Voice action review">
                <strong>{planner.proposal.reversalReview ? "Review advance reversal" : planner.proposal.applicationReview ? "Review advance application" : planner.proposal.advanceReview ? "Review customer advance" : planner.proposal.csv ? "Review CSV download" : planner.proposal.returnReview ? "Review return record" : "Review changes"}</strong>
                {planner.proposal.steps.length > 0 && <ol className="my-2 max-h-32 list-decimal overflow-auto pl-4">
                  {planner.proposal.steps.map(({tool,...fields},index)=>(
                    <li key={index} className="mb-1 break-words">
                      {tool.replaceAll("_"," ")} · {Object.entries(fields).map(([key,value])=>key+" "+(Array.isArray(value)?value.map(p=>p.method+" ₹"+p.amount+(p.reference?" "+p.reference:"")).join(", ")||"credit":String(value))).join(" · ")}
                    </li>
                  ))}
                </ol>}
                <p className="mb-2 max-h-24 overflow-auto whitespace-pre-line">{planner.proposal.preview.results.join("\n")}</p>
                {planner.proposal.advanceReview && (
                  <label className="mb-2 flex items-center gap-2">
                    <input type="checkbox" checked={planner.advanceAcknowledged} onChange={event => planner.acknowledgeAdvance(event.target.checked)} />
                    I already received this payment outside DigiVoice
                  </label>
                )}
                {planner.proposal.returnReview?.refund && (
                  <label className="mb-2 flex items-center gap-2">
                    <input type="checkbox" checked={planner.refundAcknowledged} onChange={event => planner.acknowledgeRefund(event.target.checked)} />
                    I already issued this refund outside DigiVoice
                  </label>
                )}
                <button type="button" className="rounded-lg bg-primary px-3 py-2 text-primary-foreground" onClick={()=>void planner.respond(true)}>Confirm plan</button>
                <button type="button" className="ml-2 p-2" onClick={()=>void planner.respond(false)}>Cancel plan</button>
              </section>
            )}
            {pending ? (
              <div
                className={cn(
                  "rounded-[20px] border p-3.5",
                  pending.preview.destructive
                    ? "border-red-200 bg-red-50/80 dark:border-red-500/30 dark:bg-red-500/10"
                    : "border-amber-200 bg-amber-50/80 dark:border-amber-500/30 dark:bg-amber-500/10"
                )}
                role="group"
                aria-label="Confirm shop action"
              >
                <div className="flex items-start gap-2">
                  <CircleAlert
                    className={cn(
                      "mt-0.5 size-4 shrink-0",
                      pending.preview.destructive
                        ? "text-red-600 dark:text-red-300"
                        : "text-amber-600 dark:text-amber-300"
                    )}
                  />
                  <div className="min-w-0">
                    <p className="font-medium text-sm leading-snug">
                      {pending.preview.title}
                    </p>
                    <p className="mt-1 text-muted-foreground text-xs leading-relaxed">
                      {pending.preview.description}
                    </p>
                  </div>
                </div>
                {pending.preview.details.length ? (
                  <dl className="mt-3 space-y-1 rounded-xl border border-black/5 bg-background/50 p-2.5 dark:border-white/10">
                    {pending.preview.details.map((detail) => (
                      <div
                        className="flex items-baseline justify-between gap-3 text-[11px]"
                        key={detail.label}
                      >
                        <dt className="text-muted-foreground">{detail.label}</dt>
                        <dd className="text-right font-medium">{detail.value}</dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
                {pending.preview.problem ? (
                  <p className="mt-2 rounded-lg bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-700 dark:text-red-300">
                    {pending.preview.problem}
                  </p>
                ) : null}
                <div className="mt-3 flex gap-2">
                  <button
                    aria-label="Confirm shop action"
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full bg-primary px-3 font-semibold text-xs text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
                    disabled={pending.busy || Boolean(pending.preview.problem)}
                    onClick={() => void confirmPending(true)}
                    type="button"
                  >
                    {pending.busy ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Check className="size-3.5" />
                    )}
                    {pending.preview.confirmLabel}
                  </button>
                  <button
                    className="h-9 flex-1 rounded-full border border-border bg-card px-3 font-medium text-xs transition hover:bg-muted disabled:opacity-50"
                    disabled={pending.busy}
                    onClick={() => void confirmPending(false)}
                    type="button"
                  >
                    Not now
                  </button>
                </div>
              </div>
            ) : null}

            {messageError ? (
              <div className="flex items-start gap-2 rounded-[16px] border border-red-200 bg-red-50/70 px-3 py-2 text-[11px] text-red-950 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-100">
                <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
                <p className="min-w-0 flex-1 leading-relaxed">{messageError}</p>
                <button
                  aria-label="Dismiss Digi error"
                  className="opacity-60 hover:opacity-100"
                  onClick={() => setMessageError("")}
                  type="button"
                >
                  <X className="size-3" />
                </button>
              </div>
            ) : null}
          </div>
          </div>
          </div>
          {showLatest && (
            <button type="button" className="absolute right-3 bottom-20 z-10 rounded-full border bg-card px-3 py-1.5 text-xs shadow-md"
              onClick={() => {
                followLatest.current = true
                const history = historyRef.current
                if (history) history.scrollTop = history.scrollHeight
                setShowLatest(false)
              }}>
              Scroll to latest ↓
            </button>
          )}

          {recording || browserListening ? (
            <div
              className="shrink-0 rounded-2xl border border-border/70 bg-card/80 px-3"
              data-testid="digi-ai-voice"
            >
              <AIVoice
                className="py-3"
                demo={false}
                listening
                onStop={() => void toggleRecording()}
              />
              {browserListening ? (
                <div className="pb-2" aria-label="Live dictation preview">
                  <p className="text-[10px] font-medium text-muted-foreground">
                    {liveTranscript ? "Live preview · not final" : "Live dictation · waiting for speech"}
                  </p>
                  {liveTranscript && <p className="mt-1 max-h-16 overflow-auto break-words text-xs">{liveTranscript}</p>}
                </div>
              ) : (
                <p className="pb-2 text-center text-[10px] text-muted-foreground/80">
                  Listening… tap stop when you finish (20 seconds max).
                </p>
              )}
            </div>
          ) : commandsMode ? (
            <form
              aria-label="Shop command"
              className="flex shrink-0 flex-col gap-1.5 rounded-2xl border border-border p-2"
              onSubmit={(event) => {
                event.preventDefault()
                const value = commandDraft.trim()
                if (!value || modeLocked || pending?.busy) return
                const original = heardCommand
                setCommandDraft("")
                setHeardCommand(undefined)
                void ask(value, original ? "voice" : "typed", original)
              }}
            >
              <label className="text-xs font-medium">
                Editable transcript
                <textarea
                  ref={commandInput}
                  rows={2}
                  maxLength={512}
                  value={commandDraft}
                  onChange={(event) => setCommandDraft(event.target.value)}
                  className="mt-1 block w-full resize-y rounded-lg border border-border bg-background p-2 max-sm:max-h-32"
                  placeholder="Type a shop action or record one"
                />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 flex-1 text-[10px] text-muted-foreground">Check what Digi heard before running it.</p>
                <div className="flex items-center gap-2">
                  {microphone}
                  <button type="submit" disabled={!commandDraft.trim() || modeLocked || pending?.busy}
                    className="min-h-11 rounded-lg bg-primary px-3 py-1.5 text-xs text-primary-foreground disabled:opacity-60 sm:min-h-0">
                    Run command
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <AIInputSearch
              className="max-w-none shrink-0 py-0"
              inline
              onSearch={(query) => ask(query, "typed")}
              placeholder="Ask Digi — sales, stock, bills or commands"
              showModel={false}
              showToolHeader={false}
              showTools={false}
              showTrace={false}
              endActions={microphone}
            />
          )}
        </div>
    </div>
  )
}
