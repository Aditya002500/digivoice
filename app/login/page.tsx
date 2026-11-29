import { redirect } from "next/navigation"
import { authClient, usesSupabase } from "@/lib/server/supabase"
import { LoginForm } from "./form"
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ recovery?: string; error?: string }>
}) {
  const params = await searchParams
  const accountEnabled = usesSupabase()
  const recovery = params.recovery === "1"
  if (accountEnabled && !recovery && !params.error) {
    const { data } = await (await authClient({ readOnly: true })).auth.getUser()
    if (data.user) redirect("/")
  }
  return (
    <LoginForm
      accountEnabled={accountEnabled}
      reset={accountEnabled && recovery}
      error={
        params.error === "service"
          ? "The sign-in service is unavailable. Try opening your link again."
          : params.error
            ? "This link could not start a session. If you just confirmed your email, try signing in with your password."
            : undefined
      }
    />
  )
}
