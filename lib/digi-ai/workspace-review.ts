/** Bind consent to the exact account, ledger revision, and in-memory snapshot
 * that produced the preview. The server still checks the revision atomically. */
export type WorkspaceStamp<S> = {
  owner: string | null
  revision: number
  snapshot: S
}
export type WorkspaceReview<S> = WorkspaceStamp<S> & { reviewedAt: number }

const reviewLifetimeMs = 5 * 60_000

export function matchesWorkspaceReview<S>(
  review: WorkspaceReview<S>,
  current: WorkspaceStamp<S>,
  now = Date.now()
) {
  return now >= review.reviewedAt &&
    now - review.reviewedAt < reviewLifetimeMs &&
    current.owner === review.owner &&
    current.revision === review.revision &&
    current.snapshot === review.snapshot
}

export async function authorizeReviewedWrite<S>(
  review: WorkspaceReview<S>,
  readCurrent: () => WorkspaceStamp<S>,
  waitForSave: () => Promise<boolean>,
  now: () => number = Date.now
) {
  if (!matchesWorkspaceReview(review, readCurrent(), now()))
    return { ok: false, code: "revision_conflict" } as const
  const saved = await waitForSave()
  if (!matchesWorkspaceReview(review, readCurrent(), now()))
    return { ok: false, code: "revision_conflict" } as const
  return saved
    ? { ok: true, expectedRevision: review.revision, expectedOwner: review.owner } as const
    : { ok: false, code: "storage" } as const
}
