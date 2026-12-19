# Voice-managed tracking

Assistant and Commands both accept:

- `Create tracking for order ORD-1049` (the order must be finalized).
- `Update tracked delivery for order ORD-1049 to Processing`.
- `Update tracked delivery for order ORD-1049 to Dispatched`.
- The same update using a full tracking UUID instead of an order number.

A signed-in shop receives a read-only preview of its exact order and transition, then must confirm by button or voice. Processing, Dispatched, Out for delivery, Delivered, Failed and Cancelled remain governed by the existing tracking transition rules. Updates verify the owner, workspace revision and the exact stage event seen in the preview; a changed history or competing creation fails closed. Creation and updates write the existing shop tracking history, not the cart's separate delivery field. They do not dispatch, send messages, or fetch real-time carrier status. The public demo never calls the write or preview endpoint for these commands.

Verification fixtures: `tests/tracked-delivery-voice.test.ts` covers parsing, wrong targets and review data; `tests/voice-tracked-delivery.spec.ts` covers the public demo. The existing disposable-auth harness `tests/hosted.mjs` checks the authenticated tool and UI path, confirmed tracking persistence, and stale-transition refusal. Use only a local disposable stack for that harness.
