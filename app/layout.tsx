import type { Metadata, Viewport } from "next"

import "./globals.css"
import { PwaProvider } from "@/components/digivoice/pwa"
import { ThemeProvider } from "@/components/theme-provider"
import { TooltipProvider } from "@/components/ui/tooltip"

export const metadata: Metadata = {
  title: "DigiVoice — Voice-first kirana counter",
  applicationName: "DigiVoice",
  appleWebApp: { capable: true, title: "DigiVoice", statusBarStyle: "default" },
  icons: { apple: [{ url: "/pwa/apple-touch-180.png", sizes: "180x180", type: "image/png" }] },
  description:
    "Run the counter by voice: carts, queues, invoices and sales insights for your kirana store.",
}

export const viewport: Viewport = {
  themeColor: "#f6f1e4",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en-IN" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600;9..144,700&family=Manrope:wght@300;400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-svh overflow-x-clip">
        <ThemeProvider>
          <PwaProvider><TooltipProvider>{children}</TooltipProvider></PwaProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
