/**
 * What the sidekick did across sessions, for the dashboard's Today and Week and the 7-day chart: one
 * row per finished job or pass to Claude, and one row a day for the judge calls made outside a job.
 * Kept in the mod's store, 35 days at most, a key to each session: the store has no atomic write, so
 * a session only ever writes its own key, and what is shown merges them all.
 */
import { priceOf } from './cost'
import type { Totals } from '../../types'

export type HistoryRow = {
  at: number
  kind: 'chore' | 'investigate' | 'to-claude' | 'draft'
  status: 'done' | 'partial' | 'stopped' | 'failed' | 'passed' | 'given'
  ms: number
  judgeUsd: number
  workerUsd: number
  /** What the main session didn't have to spend, less what the sidekick spent; 0 when it saved nothing. */
  savedUsd: number
  id: string
  /** Draft rows: how many judge calls outside a job (typing pauses, shadow messages, reviews) that day; a warm-up adds money and no count. */
  count?: number
}

/** The key 0.7.x kept every session's rows under, together; now only read. */
export const HISTORY_KEY = 'history'
/** The key a session keeps its own rows under. */
export const historyKey = (session: string): string => `${HISTORY_KEY}:${session}`
export const isHistoryKey = (key: string): boolean => key === HISTORY_KEY || key.startsWith(`${HISTORY_KEY}:`)
export const KEEP_DAYS = 35
const DAY_MS = 24 * 60 * 60 * 1000

const KINDS: readonly HistoryRow['kind'][] = ['chore', 'investigate', 'to-claude', 'draft']
const STATUSES: readonly HistoryRow['status'][] = ['done', 'partial', 'stopped', 'failed', 'passed', 'given']

/** Local midnight on the day `now` falls in. */
export function startOfDay(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** Local midnight six calendar days before today's: the Week tab's span, the same seven days as the chart. */
export function weekStart(now: number): number {
  const d = new Date(startOfDay(now))
  d.setDate(d.getDate() - 6)
  return d.getTime()
}

/** Rows as the store holds them, whatever wrote them; anything unreadable is dropped. */
export function toRows(raw: unknown): HistoryRow[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((r): r is HistoryRow => {
    if (r === null || typeof r !== 'object') return false
    const row = r as Record<string, unknown>
    return (
      typeof row.at === 'number' &&
      KINDS.includes(row.kind as HistoryRow['kind']) &&
      STATUSES.includes(row.status as HistoryRow['status']) &&
      typeof row.judgeUsd === 'number' &&
      typeof row.workerUsd === 'number' &&
      typeof row.savedUsd === 'number' &&
      typeof row.id === 'string'
    )
  })
}

/**
 * Every session's rows as one list, oldest first. Earlier lists win a tie, so they come in order of
 * trust: this session's own, other sessions', the shared key of 0.7.x last (its copy of a job is the
 * stale one, as a later update is only ever written to a session's own key): a job that is in two
 * (copied from the shared key into a session's own) is counted once. Draft rows are a day's total
 * each and never tie.
 */
export function mergeHistory(lists: readonly (readonly HistoryRow[])[]): HistoryRow[] {
  const seen = new Set<string>()
  const merged: HistoryRow[] = []
  for (const list of lists) {
    for (const row of list) {
      if (row.kind !== 'draft') {
        const key = `${row.kind}|${row.id}|${row.at}`
        if (seen.has(key)) continue
        seen.add(key)
      }
      merged.push(row)
    }
  }
  return merged.sort((a, b) => a.at - b.at)
}

/** How long a session's key sits untouched before it may be taken for finished: far past the 35 days shown, since age only suggests a session is over. */
export const GONE_DAYS = 90

/** Whether a stored list is rows that are all older than `GONE_DAYS`, so its key may go. Anything else, unreadable included, stays. */
export function isExpired(raw: unknown, now: number): boolean {
  return Array.isArray(raw) && raw.every(r => r !== null && typeof r === 'object' && typeof (r as { at?: unknown }).at === 'number' && (r as { at: number }).at < now - GONE_DAYS * DAY_MS)
}

/** Adds a row, dropping what is older than 35 days; draft spend joins the day's draft row. */
export function appendRow(rows: readonly HistoryRow[], row: HistoryRow, now: number): HistoryRow[] {
  const kept = rows.filter(r => r.at >= now - KEEP_DAYS * DAY_MS)
  if (row.kind === 'draft') {
    const day = startOfDay(row.at)
    const same = kept.findIndex(r => r.kind === 'draft' && startOfDay(r.at) === day)
    if (same >= 0) {
      const merged = { ...kept[same]!, judgeUsd: kept[same]!.judgeUsd + row.judgeUsd, count: (kept[same]!.count ?? 1) + (row.count ?? 1) }
      return kept.map((r, i) => (i === same ? merged : r))
    }
  }
  return [...kept, row]
}

/** A job given to the main session after all: what it saved is spent again. */
export function markGiven(rows: readonly HistoryRow[], id: string): HistoryRow[] {
  return rows.map(r => (r.id === id && (r.kind === 'chore' || r.kind === 'investigate') ? { ...r, status: 'given' as const, savedUsd: 0 } : r))
}

export type { Totals }

export const NO_TOTALS: Totals = { done: 0, chores: 0, looks: 0, toClaude: 0, drafts: 0, costUsd: 0, savedUsd: 0, draftUsd: 0, choreUsd: 0, lookUsd: 0, claudeUsd: 0 }

const isFinished = (r: HistoryRow): boolean => r.status === 'done' || r.status === 'partial'

/** Everything from `from` on, as the tiles and bars count it. */
export function totals(rows: readonly HistoryRow[], from: number): Totals {
  const t = { ...NO_TOTALS }
  for (const r of rows) {
    if (r.at < from) continue
    const spent = r.judgeUsd + r.workerUsd
    t.costUsd += spent
    t.savedUsd += r.savedUsd
    if (r.kind === 'chore') {
      t.choreUsd += spent
      if (isFinished(r)) t.chores += 1
    } else if (r.kind === 'investigate') {
      t.lookUsd += spent
      if (isFinished(r)) t.looks += 1
    } else if (r.kind === 'to-claude') {
      t.toClaude += 1
      t.claudeUsd += spent
    } else {
      t.drafts += r.count ?? 1
      t.draftUsd += spent
    }
  }
  t.done = t.chores + t.looks
  t.savedUsd = Math.max(0, t.savedUsd)
  return t
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export type Day = { label: string; jobs: number; isToday: boolean; savedUsd: number; costUsd: number }

/** Finished jobs, saving and spend per day for the last `days` days, oldest first, today last. */
export function perDay(rows: readonly HistoryRow[], now: number, days = 7): Day[] {
  const today = startOfDay(now)
  return Array.from({ length: days }, (_, i) => {
    // Step back by calendar days, so a daylight-saving change never skips or doubles one.
    const d = new Date(today)
    d.setDate(d.getDate() - (days - 1 - i))
    const start = d.getTime()
    const next = new Date(start)
    next.setDate(next.getDate() + 1)
    const inDay = rows.filter(r => r.at >= start && r.at < next.getTime())
    const jobs = inDay.filter(r => (r.kind === 'chore' || r.kind === 'investigate') && isFinished(r)).length
    const savedUsd = inDay.reduce((n, r) => n + r.savedUsd, 0)
    const costUsd = inDay.reduce((n, r) => n + r.judgeUsd + r.workerUsd, 0)
    return { label: WEEKDAYS[d.getDay()] ?? '', jobs, isToday: start === today, savedUsd, costUsd }
  })
}

export function bestDay(days: readonly Day[]): Day | undefined {
  return days.reduce<Day | undefined>((best, d) => (d.jobs > 0 && (best === undefined || d.jobs > best.jobs) ? d : best), undefined)
}

/** Days in a row with work, ending today. */
export function streak(days: readonly Day[]): number {
  let n = 0
  for (let i = days.length - 1; i >= 0 && (days[i]?.jobs ?? 0) > 0; i -= 1) n += 1
  return n
}

/** How the jobs since `from` went: how many it tried, finished, and how long a finished one took. */
export function trackRecord(rows: readonly HistoryRow[], from: number): { tried: number; finished: number; avgMs: number } {
  const jobs = rows.filter(r => r.at >= from && (r.kind === 'chore' || r.kind === 'investigate'))
  const finished = jobs.filter(isFinished)
  const timed = finished.filter(r => r.ms > 0)
  return { tried: jobs.length, finished: finished.length, avgMs: timed.length === 0 ? 0 : timed.reduce((n, r) => n + r.ms, 0) / timed.length }
}

/** How long ago, in the largest unit that fits. */
export function agoText(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`
}

const DEFAULT_CONTEXT = 40_000
const TURN_OUTPUT = 500

/**
 * What one main-session turn would have cost for the job the sidekick took, less what the
 * sidekick spent on it; never below 0. The turn is priced as the main session's context read from
 * cache plus 500 output tokens, at the main model's rates. An estimate, and the tile says so.
 */
export function savedFor(mainModel: string, contextTokens: number | undefined, spentUsd: number): number {
  const context = contextTokens !== undefined && contextTokens > 0 ? contextTokens : DEFAULT_CONTEXT
  const price = priceOf(mainModel, context) ?? priceOf('opus')!
  const turn = (context * price.input * price.cacheRead) / 1_000_000 + (TURN_OUTPUT * price.output) / 1_000_000
  return Math.max(0, turn - spentUsd)
}
