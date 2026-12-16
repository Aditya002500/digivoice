import type { ShopExpense } from "../digivoice/types"
import { periodBounds } from "./periods"
import type { Period } from "./types"

const aliases: Record<Period, readonly string[]> = {
  today: ["today", "aaj", "आज"],
  yesterday: ["yesterday", "beete kal", "kal", "बीते कल", "कल"],
  week: ["this week", "weekly", "is hafte", "iss hafte", "इस हफ्ते", "इस सप्ताह"],
  month: ["this month", "monthly", "is mahine", "iss mahine", "इस महीने", "इस माह"],
  all: ["all time", "all-time", "ab tak", "abhi tak", "अब तक"],
}

// Reuse the same accepted words for recognition and period selection.
const periodByAlias = new Map(
  (Object.entries(aliases) as [Period, readonly string[]][]).flatMap(
    ([period, words]) => words.map((alias) => [alias, period] as const)
  )
)
export const expensePeriodPattern = [...periodByAlias.keys()].join("|")

export function expensePeriodFromAlias(alias: string | undefined): Period {
  return periodByAlias.get(alias?.trim().toLowerCase() ?? "") ?? "today"
}

export const expensePeriodLabel: Record<Period, [string, string, string]> = {
  today: ["Today", "Aaj", "आज"],
  yesterday: ["Yesterday", "Kal", "कल"],
  week: ["This week", "Is hafte", "इस हफ्ते"],
  month: ["This month", "Is mahine", "इस महीने"],
  all: ["All time", "Ab tak", "अब तक"],
}

export function expenseReport(
  expenses: readonly ShopExpense[],
  period: Period,
  now: number
) {
  const { startMs, endMs } = periodBounds(period, now)
  const rows = expenses
    .map((expense) => ({ expense, at: Date.parse(expense.at) }))
    .filter(({ at }) =>
      Number.isFinite(at) && at <= now &&
      (startMs === undefined || at >= startMs) &&
      (endMs === undefined || at < endMs)
    )
    .sort((a, b) => b.at - a.at)
    .map(({ expense }) => expense)
  return {
    totalPaise: rows.reduce((sum, row) => sum + row.amountPaise, 0),
    count: rows.length,
    // Cap the presentation, never the aggregation.
    entries: rows.slice(0, 30),
  }
}
