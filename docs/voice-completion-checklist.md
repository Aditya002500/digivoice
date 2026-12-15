# DigiVoice voice completion checklist

The aim is to use the same shop records and business rules from the UI, typed Assistant, and speech. A plausible sentence, or an optimistic change before saving, is not evidence that a command succeeded. Demo records are not evidence of authenticated persistence.

## Eight-phase status

| Phase | Evidence in this checkout | Still needed |
|---|---|---|
| 1. Audit, cart, payments, microphone | Deterministic cart arithmetic, inventory/payment confirmation and synthetic microphone journeys. Open-and-add targets a unique editable cart and validates the entire request first. Quantity changes cannot fall back to an unrelated line when a specific product is named. | Verify full natural-language quantity and follow-up coverage; check real transcription in English, Hindi and Hinglish. |
| 2. Capability registry | Butler intent catalogue, local action handlers, and separate voice-tool schemas exist. | Reconcile manual and voice surfaces field by field and bring uncovered operations onto the shared handlers. |
| 3. Gemini and Bedrock | Both provider adapters have automated function-call fixtures. | Do not claim provider readiness without live synthetic calls and fallback testing. |
| 4. Grounding | Deterministic reports and record retrieval exist; a separate capability retrieval path exists for the planner. | Measure retrieval and correct entity selection for multilingual paraphrases and ambiguous records. |
| 5. Voice control | Browser tests cover core checkout, inventory, customer payments, products, settings and navigation. | Complete field-level CRUD coverage and verify the same outcomes across supported entry points. |
| 6. Conversation | There is scoped follow-up context, missing-slot collection and confirmation. Atomic cart-and-item requests use one business operation. | Broader multi-step operations and exception cases beyond the current finite plans. |
| 7. Verified writes | Shared action endpoint responds after persistence. Assistant confirmations and demo tool writes now wait for the workspace save before reporting success. | Test auth expiry, stale revisions, database rejection and retries against a disposable authenticated workspace. Audit remaining optimistic toasts. |
| 8. Final QA | Run the unit, build and credential-free browser checks below. | Final full suite after all functionality is implemented. Live credential and physical microphone validation are separate. |

## First-pass capability coverage

| Feature | Manual UI | Commands | Assistant | LLM tool | Execution verified | Persistence verified | Test status |
|---|---|---|---|---|---|---|---|
| Named cart, add, remove, change quantity, undo | Yes | Parser/handler | Yes | Partial | Unit and browser | Browser store | Core flows covered; broaden contextual paraphrases |
| Stock and payments | Yes | Partial | Yes | Yes | Confirmed ledger changes in browser | Browser store | Hosted acceptance pending |
| Invoice PDF and Gmail draft | Yes | PDF and draft routes | PDF and draft actions | Billing only | PDF downloaded; draft fields inspected | Invoice in browser store | Opening Gmail does not mark an invoice sent or attach its PDF |
| Theme, settings, navigation | Yes | Partial | Yes, per supported action | Partial | Several paths verified | Several paths verified locally | Full field-level matrix pending |
| Delivery tracking | Signed-in shop | Partial | Signed-in shop | Yes | Not in this demo run | Not in this demo run | Disposable authenticated stack required |
| Analytics, read-only queries, retrieval | Yes | Yes for supported queries | Yes | Read tools available | Unit and browser spot checks | Reads existing snapshots | Live providers not verified |

To run the credential-free browser suite, build from a separate checkout without local environment files or prebuilt public settings, then run `npm test`, `npm run build` and `npm run test:e2e`. The browser test server disables live speech/AI and authentication settings; browser tests simulate voice input. Use the separate hosted smoke suite and a disposable database/auth/mail stack for authenticated tests. Never use customer records or production credentials in automated fixtures.
