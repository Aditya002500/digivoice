import { authClient, usesSupabase } from "@/lib/server/supabase"
import { connection } from "next/server"
import { DigiVoiceApp } from "@/components/digivoice/digivoice-app"
import { DigiVoiceProvider } from "@/lib/digivoice/store"

export default async function Page() {
  await connection()
  const authenticated = usesSupabase()
  const user = authenticated
    ? (await (await authClient({ readOnly: true })).auth.getUser()).data.user
    : null
  const metadata = user?.user_metadata
  const name =
    [metadata?.full_name, metadata?.name, metadata?.given_name]
      .find(
        (value): value is string =>
          typeof value === "string" && Boolean(value.trim())
      )
      ?.trim() ?? user?.email?.split("@")[0]?.replace(/[._-]+/g, " ")
  return (
    <DigiVoiceProvider
      shared={usesSupabase() || Boolean(process.env.DATABASE_URL)}
    >
      <DigiVoiceApp
        authenticated={authenticated}
        accountName={name}
        accountEmail={user?.email}
      />
    </DigiVoiceProvider>
  )
}
