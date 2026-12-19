# DigiVoice voice acceptance · December 19, 2026

Runtime baseline: `9cd0f4b` on `digivoice-end-to-end`, local on the Mac. This is a functional audit of that code, not deployment acceptance. Browser runs use a separate Demo workspace, synthetic speech/audio and intercepted integrations. No live shop, credentials or customer messages are used.

## Coverage

| Area | Voice-supported examples | Boundary |
|---|---|---|
| Navigation | All eight top-level screens, Go back, switch Assistant and Commands, named Queue tabs and supported filters in Catalogue, Invoices, Customers, and Insights | No general next/previous tab, text search/sort, scroll, dialog, or mobile menu control |
| Appearance and input | Theme/light/dark/system, spoken-reply preferences, live browser captions and one finalized utterance; Commands can edit the transcript before Run | Push-to-talk, not always listening. Browser recognition may use its own online service; local/Whisper capture remains batch. Microphone permission stays with the browser |
| Counter and orders | Add/edit/remove cart lines, reviewed named basket and correction, hold/resume and priority, reviewed checkout and invoice download | Exact and unambiguous scope; not arbitrary screen or form manipulation |
| Catalogue | Product creation, reviewed exact price/category/low-stock edits, supported stock receipt, adjustments and waste | Text search and UI editor controls are separate; no claim of full field-level CRUD by voice |
| Billing and customers | Open exact invoice/customer, invoice balances, reviewed payments, returns and advance allocation/reversal; request PDF or open a Gmail draft | Draft is not sent email; accounting records are not payment processing or external refunds |
| Reports | Scoped shop reads and reviewed inventory, sales and invoice-summary CSVs | Not all application exports or report controls are voice-enabled |
| Delivery | Exact saved order-stage lookup; signed-in reviewed creation and transition code exists | Public Demo refuses hosted writes; signed-in persistence not verified for this version. No physical dispatch, real-time carrier tracking or notification send |
| Account and PWA | Open Settings or view installation guidance | Sign-in, sign-out, permission dialogs, installation and sensitive account flows are not voice-managed. Offline shell does not store or queue private shop changes |

## Release checks still open

- Actual signed-in PostgreSQL persistence and concurrent delivery transitions using the disposable hosted fixture. Earlier synthetic auth/database evidence predates this change.
- Live Gemini/Bedrock and Google OAuth, hosted HTTPS rollout, installation and microphone on actual Android/iPhone, and live multilingual recognition. Mocked adapters and mobile viewport checks are not substitutes.
- Voice feature parity: prioritize catalogue/customer/invoice search and sorting, named-dialog close/back and relative Queue tab navigation before claiming whole-app hands-free operation.

## Observed results

- Production build and TypeScript passed. Node unit tests: 324 passed.
- Full pre-existing Chrome suite: 69 passed. A separate end-to-end test used simulated final speech to navigate all eight sections and go back, verified each rendered section, and confirmed that the shop snapshot did not change and no AI write request was made.
- Chrome coverage includes cart correction/checkout, persistence after reload, inventory and payments, returns and advances, invoice PDF/draft, CSV contents, mobile layouts, offline privacy, and live captions that never execute interim speech.
- A loopback-only credential-free demo responded successfully on the Mac. No public deployment or Git push was made.
