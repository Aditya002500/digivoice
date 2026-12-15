import { defineConfig } from "@playwright/test"

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  workers: 1,
  timeout: 120000,
  use: {
    baseURL: "http://127.0.0.1:3493",
    viewport: { width: 1440, height: 850 },
    reducedMotion: "reduce",
    launchOptions: {
      executablePath: process.env.CHROME_EXECUTABLE || undefined,
    },
  },
  webServer: {
    command: "npm run start -- --hostname 127.0.0.1 --port 3493",
    url: "http://127.0.0.1:3493",
    // Demo tests must not inherit credentials or enable remote providers from
    // a developer's environment. Hosted tests use a separate disposable stack.
    env: {
      GEMINI_API_KEY: "",
      AWS_BEARER_TOKEN_BEDROCK: "",
      GROQ_API_KEY: "",
      DATABASE_URL: "",
      SMTP_HOST: "",
      DIGIVOICE_OWNER_PASSWORD: "",
      SUPABASE_URL: "",
      SUPABASE_PUBLISHABLE_KEY: "",
      SUPABASE_ANON_KEY: "",
      NEXT_PUBLIC_SUPABASE_URL: "",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
      DIGI_ONLINE_TTS: "off",
    },
    reuseExistingServer: false,
  },
})
