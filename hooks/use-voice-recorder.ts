"use client"

import { useEffect, useRef, useState } from "react"
import type { SpeechResult } from "@/lib/digivoice/speech.worker"

const sampleRate = 16_000
const maxRecordingMs = 20_000
const modelTimeoutMs = 120_000
type Stage = "idle" | "requesting" | "recording" | "loading" | "transcribing"

async function prepareAudio(blob: Blob) {
  const context = new AudioContext()
  try {
    const audio = await context.decodeAudioData(await blob.arrayBuffer())
    const resampler = new OfflineAudioContext(
      1,
      Math.ceil(audio.duration * sampleRate),
      sampleRate
    )
    const source = resampler.createBufferSource()
    source.buffer = audio
    source.connect(resampler.destination)
    source.start()
    return (await resampler.startRendering()).getChannelData(0)
  } finally {
    await context.close()
  }
}

export function useVoiceRecorder(onTranscript: (text: string) => void) {
  const [stage, setStage] = useState<Stage>("idle")
  const [error, setError] = useState("")
  const stream = useRef<MediaStream | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const worker = useRef<Worker | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      window.clearTimeout(timer.current)
      if (recorder.current) {
        recorder.current.onstop = null
        recorder.current.ondataavailable = null
        recorder.current.onerror = null
        if (recorder.current.state !== "inactive") recorder.current.stop()
      }
      stream.current?.getTracks().forEach((track) => track.stop())
      worker.current?.terminate()
      worker.current = null
      recorder.current = null
      stream.current = null
    }
  }, [])

  function stop() {
    if (recorder.current?.state === "recording") recorder.current.stop()
    stream.current?.getTracks().forEach((track) => track.stop())
    stream.current = null
    window.clearTimeout(timer.current)
    setStage("transcribing")
  }

  async function toggle(language: "en" | "hi") {
    if (stage === "recording") {
      stop()
      return
    }
    if (stage !== "idle") return
    if (
      !window.isSecureContext ||
      !navigator.mediaDevices?.getUserMedia ||
      !window.MediaRecorder
    ) {
      setError(
        "Microphone recording requires HTTPS or localhost and a browser that supports audio recording."
      )
      return
    }

    setError("")
    setStage("requesting")
    try {
      const input = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!mounted.current) {
        input.getTracks().forEach((track) => track.stop())
        return
      }
      stream.current = input
      const session = new MediaRecorder(input)
      recorder.current = session
      const chunks: Blob[] = []
      session.ondataavailable = ({ data }) => {
        if (data.size) chunks.push(data)
      }
      session.onerror = () => {
        session.onstop = null
        stop()
        recorder.current = null
        setStage("idle")
        setError(
          "The browser couldn’t record from this microphone. Try a different input."
        )
      }
      session.onstop = async () => {
        window.clearTimeout(timer.current)
        input.getTracks().forEach((track) => track.stop())
        stream.current = null
        recorder.current = null
        setStage("transcribing")
        try {
          const samples = await prepareAudio(
            new Blob(chunks, { type: session.mimeType })
          )
          if (!mounted.current) return
          if (
            samples.length < sampleRate / 5 ||
            !samples.some((sample) => Math.abs(sample) > 0.007)
          ) {
            setStage("idle")
            setError(
              "No speech was detected. Speak after recording starts, then press Stop and transcribe."
            )
            return
          }
          const recognizer = (worker.current ??= new Worker(
            new URL("../lib/digivoice/speech.worker.ts", import.meta.url),
            { type: "module" }
          ))
          const resetRecognizer = (message: string) => {
            window.clearTimeout(timer.current)
            recognizer.terminate()
            worker.current = null
            setStage("idle")
            setError(message)
          }
          recognizer.onerror = () =>
            resetRecognizer(
              "Couldn’t start on-device speech recognition. Try again or use keyboard dictation."
            )
          recognizer.onmessage = ({ data }: MessageEvent<SpeechResult>) => {
            if (data.kind === "loading" || data.kind === "transcribing") {
              setStage(data.kind)
              return
            }
            window.clearTimeout(timer.current)
            setStage("idle")
            if (data.kind === "complete" && data.text) onTranscript(data.text)
            else
              setError(
                data.kind === "error"
                  ? data.message
                  : "No words were recognized. Try speaking clearly into the microphone."
              )
          }
          timer.current = window.setTimeout(
            () =>
              resetRecognizer(
                "Speech recognition took too long. Check your connection or try keyboard dictation."
              ),
            modelTimeoutMs
          )
          recognizer.postMessage({ samples, language }, [samples.buffer])
        } catch {
          window.clearTimeout(timer.current)
          if (!mounted.current) return
          setStage("idle")
          setError(
            "Couldn’t read this recording. Try again or use keyboard dictation."
          )
        }
      }
      session.start()
      setStage("recording")
      timer.current = window.setTimeout(stop, maxRecordingMs)
    } catch (cause) {
      stream.current?.getTracks().forEach((track) => track.stop())
      stream.current = null
      recorder.current = null
      if (!mounted.current) return
      setStage("idle")
      const name = cause instanceof DOMException ? cause.name : ""
      setError(
        name === "NotAllowedError"
          ? "Microphone permission was denied. Allow it in your browser’s site settings."
          : name === "NotFoundError" || name === "NotReadableError"
            ? "The browser couldn’t access a microphone. Check your input device."
            : "Couldn’t start the microphone. Check your browser’s microphone settings."
      )
    }
  }

  return { stage, error, toggle }
}
