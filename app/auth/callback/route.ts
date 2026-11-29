import { NextResponse } from "next/server"
import { authClient } from "@/lib/server/supabase"

export async function GET(request: Request) {
  const url = new URL(request.url)
  const base = process.env.APP_URL ?? url.origin
  const code = url.searchParams.get("code")
  const tokenHash = url.searchParams.get("token_hash")
  const type = url.searchParams.get("type")
  const recovery =
    type === "recovery" || url.searchParams.get("recovery") === "1"

  try {
    if (
      code ||
      (tokenHash &&
        (type === "email" || type === "signup" || type === "recovery"))
    ) {
      const { auth } = await authClient()
      const result = code
        ? await auth.exchangeCodeForSession(code)
        : await auth.verifyOtp({
            token_hash: tokenHash!,
            type: type === "recovery" ? "recovery" : "email",
          })
      if (!result.error && result.data.session) {
        const response = NextResponse.redirect(
          new URL(recovery ? "/login?recovery=1" : "/", base)
        )
        response.headers.set("Cache-Control", "no-store")
        response.headers.set("Referrer-Policy", "no-referrer")
        return response
      }
    }
  } catch {
    return NextResponse.redirect(new URL("/login?error=service", base))
  }
  return NextResponse.redirect(new URL("/login?error=callback", base))
}
