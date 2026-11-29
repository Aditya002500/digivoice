import { env, pipeline } from "@huggingface/transformers"

type SpeechLanguage = "en" | "hi"
type SpeechRequest = { samples: Float32Array; language: SpeechLanguage }
export type SpeechResult =
  | { kind: "loading" }
  | { kind: "transcribing" }
  | { kind: "complete"; text: string }
  | { kind: "error"; message: string }

const worker = self as unknown as {
  postMessage(message: SpeechResult): void
  onmessage: (event: MessageEvent<SpeechRequest>) => void
}

const models = {
  en: { id: "onnx-community/whisper-base", revision: "1846881" },
  hi: {
    id: "Hirecentive-D3l/Whisper-Hindi2Hinglish-Swift-ONNX",
    revision: "2421166",
  },
}

env.allowLocalModels = false
env.useBrowserCache = typeof caches !== "undefined"
if (env.backends.onnx.wasm) env.backends.onnx.wasm.numThreads = 1

function loadRecognizer(language: SpeechLanguage) {
  const { id, revision } = models[language]
  return pipeline("automatic-speech-recognition", id, {
    revision,
    device: "wasm",
    dtype: "q8",
  })
}

let recognizer: Awaited<ReturnType<typeof loadRecognizer>> | undefined
let loadedLanguage: SpeechLanguage | undefined

worker.onmessage = async ({ data: { samples, language } }) => {
  if (!recognizer || loadedLanguage !== language) {
    worker.postMessage({ kind: "loading" })
    try {
      await recognizer?.dispose()
      recognizer = await loadRecognizer(language)
      loadedLanguage = language
    } catch {
      recognizer = undefined
      worker.postMessage({
        kind: "error",
        message:
          "Couldn’t load the speech model. Check your connection and try again.",
      })
      return
    }
  }

  worker.postMessage({ kind: "transcribing" })
  try {
    // The Hindi/Hinglish model uses the English token to produce Latin-script Hindi.
    const result = await recognizer(samples, {
      language: "en",
      task: "transcribe",
      max_new_tokens: 96,
    })
    const text = Array.isArray(result)
      ? result.map((part) => part.text).join(" ")
      : result.text
    worker.postMessage({ kind: "complete", text: text.trim() })
  } catch {
    worker.postMessage({
      kind: "error",
      message:
        "Couldn’t transcribe this recording. Try speaking a shorter command.",
    })
  }
}
