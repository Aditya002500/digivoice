export interface StoreApproval<Request, State> {
  readonly request: Request
  matches(state: State, now?: number): boolean
}

export function captureApproval<Request, State>(
  request: Request, state: State, at = Date.now(),
  sameState: (reviewed: State, current: State) => boolean = (reviewed, current) => reviewed === current
): StoreApproval<Request, State> {
  return {
    request: structuredClone(request),
    matches: (current, now = Date.now()) =>
      sameState(state, current) && now >= at && now - at < 5 * 60_000,
  }
}

export function takeApproval<Request, State>(cell: { current: StoreApproval<Request, State> | null }) {
  const approval = cell.current
  cell.current = null
  return approval
}

export async function waitForApprovedSave<Outcome extends { ok: boolean; reply: string }>(outcome: Outcome, wait: () => Promise<boolean>): Promise<Outcome> {
  if (!outcome.ok) return outcome
  try { if (await wait()) return outcome } catch { /* An unverified write is not success. */ }
  return { ...outcome, ok: false, reply: "The change was applied in this tab, but saving could not be confirmed. Check storage before trying again." }
}

type ReviewedTender = { amountPaise: number; method: string; reference?: string }
export function reconcileApprovedTenders<T extends ReviewedTender>(reviewed?: T[], submitted?: T[]) {
  if (reviewed && submitted) {
    const keys = (entries: T[]) => entries.map(tender => [tender.method, tender.amountPaise].join(":")).sort()
    const a = keys(reviewed)
    const b = keys(submitted)
    if (a.length !== b.length || a.some((key, index) => key !== b[index]))
      return { ok: false } as const
  }
  // The checkout form may add a reference or reorder rows, but it cannot
  // replace the amount or method on a split captured from an approved request.
  return { ok: true, tenders: structuredClone(submitted ?? reviewed ?? []) } as const
}


/** Post-save audit messages can append while the next review is open. They
 * do not change its business inputs. Any other field change invalidates it. */
export function sameReviewedLedger<State extends { voiceLogs: unknown }>(reviewed: State, current: State) {
  const keys = new Set([...Object.keys(reviewed), ...Object.keys(current)]) as Set<keyof State>
  for (const key of keys) {
    if (key !== "voiceLogs" && reviewed[key] !== current[key]) return false
  }
  return true
}
