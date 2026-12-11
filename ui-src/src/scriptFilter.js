// Pure helpers for the scripts list: today+yesterday filter, lock file I/O,
// pending-deletion window, sort.
// America/New_York calendar date is the source of truth for "today / yesterday".
// Pending Deletion is a fixed 7×24h from the moment a script ages out of that
// window (stored in scripts/pending.json), so a restart does not shorten it.

export const LOCK_FILE = 'locked.json'
export const PENDING_FILE = 'pending.json'
export const PENDING_MS = 7 * 864e5

export function isLockFile(name) {
  return String(name || '').toLowerCase() === LOCK_FILE
}

export function isMetaFile(name) {
  const n = String(name || '').toLowerCase()
  return n === LOCK_FILE || n === PENDING_FILE
}

export function nyDay(ms) {
  return new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
}

export function isTodayNY(ms, now = Date.now()) {
  if (ms == null || isNaN(ms)) return false
  return nyDay(ms) === nyDay(now)
}

// Created today or yesterday (America/New_York calendar days). Scripts written
// the evening before still show up the next morning.
export function isRecentNY(ms, now = Date.now()) {
  if (ms == null || isNaN(ms)) return false
  return nyDay(ms) >= nyDay(now - 864e5)
}

// Parse a created: header (YYYY-MM-DD or YYYY-MM-DDTHH:MM[:SS]) to a timestamp.
// Datetimes without a zone are treated as local time (Matt's PC is America/New_York).
export function parseCreatedMs(created, fallbackMs = null) {
  if (created != null && String(created).trim()) {
    let s = String(created).trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += 'T12:00:00'
    else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) s += ':00'
    const t = Date.parse(s)
    if (!isNaN(t)) return t
  }
  return fallbackMs == null || isNaN(fallbackMs) ? null : fallbackMs
}

export function isLockedName(locks, k) {
  if (!k || !locks) return false
  if (locks[k]) return true
  const kl = String(k).toLowerCase()
  for (const key of Object.keys(locks)) {
    if (locks[key] && key.toLowerCase() === kl) return true
  }
  return false
}

export function shouldKeep(row, locks, now = Date.now()) {
  if (row && isLockedName(locks, row.k)) return true
  return isRecentNY(row && row.created, now)
}

// Locked scripts cannot be deleted (trash or keyboard) until unlocked.
export function canDelete(locks, k) {
  return !!k && !isLockedName(locks, k)
}

function normalizeEntered(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && String(v).trim()) {
    const s = String(v).trim()
    if (/^-?\d+$/.test(s)) {
      const n = Number(s)
      if (Number.isFinite(n)) return n
    }
    const t = Date.parse(s)
    if (!Number.isNaN(t)) return t
  }
  return null
}

// When this filename first entered Pending Deletion, or null if it never has.
// Match is case-insensitive, same as locks.
export function pendingEntered(pending, k) {
  if (!k || !pending || typeof pending !== 'object') return null
  if (Object.prototype.hasOwnProperty.call(pending, k)) {
    const direct = normalizeEntered(pending[k])
    if (direct != null) return direct
  }
  const kl = String(k).toLowerCase()
  for (const key of Object.keys(pending)) {
    if (key.toLowerCase() === kl) {
      const t = normalizeEntered(pending[key])
      if (t != null) return t
    }
  }
  return null
}

export function clearPending(pending, k) {
  const next = { ...(pending || {}) }
  const kl = String(k || '').toLowerCase()
  for (const key of Object.keys(next)) {
    if (key === k || key.toLowerCase() === kl) delete next[key]
  }
  return next
}

// Record `now` the first time a script is seen outside the active window.
// An existing stamp is kept so the 7 days are not restarted on refresh.
export function stampPending(pending, k, now) {
  if (pendingEntered(pending, k) != null) return pending || {}
  return { ...clearPending(pending, k), [k]: now }
}

export function parsePending(text) {
  try {
    const j = JSON.parse(text)
    if (!j || typeof j !== 'object' || Array.isArray(j)) return {}
    const src = j.pending && typeof j.pending === 'object' && !Array.isArray(j.pending) ? j.pending : j
    const out = {}
    for (const [k, v] of Object.entries(src)) {
      if (!k || k === 'pending' || isMetaFile(k)) continue
      const t = normalizeEntered(v)
      if (t == null) continue
      out[k] = t
    }
    return out
  } catch (e) { /* ignore invalid JSON */ }
  return {}
}

export function serializePending(pending) {
  const out = {}
  const keys = Object.keys(pending || {})
    .filter((k) => !isMetaFile(k) && normalizeEntered(pending[k]) != null)
    .sort((a, b) => a.localeCompare(b))
  for (const k of keys) out[k] = normalizeEntered(pending[k])
  return JSON.stringify(out, null, 2) + '\n'
}

// 'keep'    locked, or created today/yesterday — main list
// 'pending' aged out, still inside the 7-day window (missing stamp = just entered)
// 'delete'  pending window has elapsed
export function retention(row, locks, pending, now = Date.now()) {
  if (row && isLockedName(locks, row.k)) return 'keep'
  if (isRecentNY(row && row.created, now)) return 'keep'
  const entered = pendingEntered(pending, row && row.k)
  const since = entered == null ? now : entered
  if (now - since >= PENDING_MS) return 'delete'
  return 'pending'
}

export function pendingDaysLeft(enteredMs, now = Date.now()) {
  const entered = normalizeEntered(enteredMs)
  if (entered == null) return 0
  const left = entered + PENDING_MS - now
  if (left <= 0) return 0
  return Math.ceil(left / 864e5)
}

export function pendingDeleteLabel(enteredMs, now = Date.now()) {
  const days = pendingDaysLeft(enteredMs, now)
  if (days <= 0) return 'Deletes today'
  if (days === 1) return 'Deletes in 1 day'
  return 'Deletes in ' + days + ' days'
}

function decorate(row, locks, pending, now, isPending) {
  const locked = isLockedName(locks, row.k)
  const entered = pendingEntered(pending, row.k)
  const pendingFlag = !!isPending && !locked
  return {
    ...row,
    locked,
    pending: pendingFlag,
    pendingSince: pendingFlag ? (entered == null ? now : entered) : null,
  }
}

// Decide the next pending map, which files to move to _deleted, and the rows
// still shown. Does not touch the filesystem. Expired stamps stay in `pending`
// until the caller actually moves the file (a failed move must not restart the clock).
// opts.wipe === false leaves expired scripts in the list (used while recording).
export function planRetention(rows, locks, pending, now = Date.now(), opts) {
  const allowWipe = !opts || opts.wipe !== false
  let next = parsePending(serializePending(pending || {}))
  const wipe = []
  const kept = []
  for (const r of rows || []) {
    if (!r || isMetaFile(r.k)) continue
    const state = retention(r, locks, next, now)
    if (state === 'keep') {
      if (pendingEntered(next, r.k) != null) next = clearPending(next, r.k)
      kept.push(decorate(r, locks, next, now, false))
      continue
    }
    if (state === 'pending') {
      if (pendingEntered(next, r.k) == null) next = stampPending(next, r.k, now)
      kept.push(decorate(r, locks, next, now, true))
      continue
    }
    if (!allowWipe) {
      kept.push(decorate(r, locks, next, now, true))
      continue
    }
    wipe.push(r.k)
  }
  const live = new Set((rows || []).filter((r) => r && r.k && !isMetaFile(r.k)).map((r) => String(r.k).toLowerCase()))
  for (const key of Object.keys(next)) {
    if (!live.has(key.toLowerCase())) next = clearPending(next, key)
  }
  return {
    pending: next,
    dirty: serializePending(pending || {}) !== serializePending(next),
    wipe,
    visible: sortVisible(kept),
  }
}

export function parseLocks(text) {
  try {
    const j = JSON.parse(text)
    if (Array.isArray(j)) {
      const out = {}
      for (const k of j) if (k && !isLockFile(k)) out[String(k)] = true
      return out
    }
    if (j && typeof j === 'object') {
      const src = j.locks && typeof j.locks === 'object' && !Array.isArray(j.locks) ? j.locks : j
      const out = {}
      for (const [k, v] of Object.entries(src)) {
        if (k && k !== 'locks' && v && !isLockFile(k)) out[k] = true
      }
      return out
    }
  } catch (e) { /* ignore invalid JSON */ }
  return {}
}

export function serializeLocks(locks) {
  const out = {}
  const keys = Object.keys(locks || {}).filter((k) => locks[k] && !isLockFile(k)).sort((a, b) => a.localeCompare(b))
  for (const k of keys) out[k] = true
  return JSON.stringify(out, null, 2) + '\n'
}

export function clearLock(locks, k) {
  const next = { ...locks }
  const kl = String(k).toLowerCase()
  for (const key of Object.keys(next)) {
    if (key === k || key.toLowerCase() === kl) delete next[key]
  }
  return next
}

export function sortVisible(rows) {
  return [...rows].sort((a, b) => {
    const rank = (r) => (r.locked ? 2 : r.pending ? 0 : 1)
    const d = rank(b) - rank(a)
    if (d) return d
    return ((b.created || 0) - (a.created || 0)) || String(a.k).localeCompare(String(b.k))
  })
}
