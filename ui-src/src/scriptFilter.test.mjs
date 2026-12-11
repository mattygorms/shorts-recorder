import { strict as assert } from 'node:assert'
import {
  isLockFile, isMetaFile, nyDay, isTodayNY, isRecentNY, parseCreatedMs, isLockedName, shouldKeep,
  parseLocks, serializeLocks, clearLock, sortVisible, canDelete, LOCK_FILE,
  PENDING_FILE, PENDING_MS, pendingEntered, clearPending, stampPending, parsePending, serializePending,
  retention, pendingDaysLeft, pendingDeleteLabel, planRetention
} from './scriptFilter.js'

const NY = 'America/New_York'
// Friday Nov 13, 2026 09:40 America/New_York = 14:40 UTC
const NOW = Date.parse('2026-11-13T14:40:00Z')

function ny(s) { return Date.parse(s) }

assert.equal(isLockFile('locked.json'), true)
assert.equal(isLockFile('LOCKED.JSON'), true)
assert.equal(isLockFile('locked.json.bak'), false)
assert.equal(isLockFile('harbor-rust-fallout-mad-max-survival.txt'), false)
assert.equal(isLockFile('pending.json'), false)
assert.equal(LOCK_FILE, 'locked.json')
assert.equal(PENDING_FILE, 'pending.json')
assert.equal(PENDING_MS, 7 * 864e5)
assert.equal(isMetaFile('locked.json'), true)
assert.equal(isMetaFile('PENDING.JSON'), true)
assert.equal(isMetaFile('notes.txt'), false)

assert.equal(nyDay(NOW), '2026-11-13')
// 11:30 PM ET on Nov 12 is Nov 13 04:30 UTC
assert.equal(nyDay(Date.parse('2026-11-13T04:30:00Z')), '2026-11-12')
assert.equal(isTodayNY(NOW, NOW), true)
assert.equal(isTodayNY(Date.parse('2026-11-13T05:00:00Z'), NOW), true) // midnight ET
assert.equal(isTodayNY(Date.parse('2026-11-13T04:30:00Z'), NOW), false) // still Nov 12 ET
assert.equal(isTodayNY(Date.parse('2026-11-12T18:00:00Z'), NOW), false)
assert.equal(isTodayNY(null, NOW), false)
assert.equal(isTodayNY(undefined, NOW), false)
assert.equal(isTodayNY(NaN, NOW), false)

// created: header without seconds, parsed as local; box is America/New_York
const created = parseCreatedMs('2026-11-13T09:32')
assert.ok(created && isTodayNY(created, NOW))
assert.equal(isTodayNY(parseCreatedMs('2026-11-12T13:17:00'), NOW), false)
assert.equal(isTodayNY(parseCreatedMs('2026-11-13'), NOW), true)
assert.equal(parseCreatedMs(''), null)
assert.equal(parseCreatedMs(null, 123), 123)
assert.equal(parseCreatedMs('not-a-date', 456), 456)

const locks = { 'trollheim-gnomes-minecraft-devs.txt': true }
assert.equal(isLockedName(locks, 'trollheim-gnomes-minecraft-devs.txt'), true)
assert.equal(isLockedName(locks, 'Trollheim-Gnomes-Minecraft-Devs.txt'), true)
assert.equal(isLockedName(locks, 'other.txt'), false)
assert.equal(isLockedName({}, 'trollheim-gnomes-minecraft-devs.txt'), false)

// today + yesterday (ET) are kept; two days back is not
assert.equal(isRecentNY(parseCreatedMs('2026-11-12T00:05:00'), NOW), true)
assert.equal(isRecentNY(parseCreatedMs('2026-11-11T23:59:00'), NOW), false)
assert.equal(isRecentNY(null, NOW), false)
assert.equal(shouldKeep({ k: 'yday.txt', created: parseCreatedMs('2026-11-12T13:17:00') }, {}, NOW), true)
assert.equal(shouldKeep({ k: 'old.txt', created: parseCreatedMs('2026-11-11T13:17:00') }, {}, NOW), false)
assert.equal(shouldKeep({ k: 'old.txt', created: parseCreatedMs('2026-11-12T13:17:00') }, { 'old.txt': true }, NOW), true)
assert.equal(shouldKeep({ k: 'today.txt', created: parseCreatedMs('2026-11-13T09:32:00') }, {}, NOW), true)
assert.equal(shouldKeep({ k: 'nodate.txt', created: null }, {}, NOW), false)
assert.equal(shouldKeep({ k: 'OLD.TXT', created: parseCreatedMs('2026-11-10T05:00:00') }, { 'old.txt': true }, NOW), true)

assert.deepEqual(parseLocks('{"a.txt":true,"b.txt":false}'), { 'a.txt': true })
assert.deepEqual(parseLocks('["x.txt","locked.json"]'), { 'x.txt': true })
assert.deepEqual(parseLocks('{"locks":{"y.txt":true}}'), { 'y.txt': true })
assert.deepEqual(parseLocks('not json'), {})
assert.deepEqual(parseLocks(''), {})
assert.equal(serializeLocks({ 'b.txt': true, 'a.txt': true, 'locked.json': true, 'c.txt': false }),
  '{\n  "a.txt": true,\n  "b.txt": true\n}\n')
assert.deepEqual(clearLock({ 'Old.txt': true, 'keep.txt': true }, 'old.txt'), { 'keep.txt': true })

const sorted = sortVisible([
  { k: 'today-older.txt', created: 100, locked: false },
  { k: 'locked-older.txt', created: 50, locked: true },
  { k: 'pending-newer.txt', created: 90, locked: false, pending: true },
  { k: 'today-newer.txt', created: 200, locked: false },
  { k: 'locked-newer.txt', created: 80, locked: true },
  { k: 'pending-older.txt', created: 40, locked: false, pending: true },
])
assert.deepEqual(sorted.map((r) => r.k), [
  'locked-newer.txt',
  'locked-older.txt',
  'today-newer.txt',
  'today-older.txt',
  'pending-newer.txt',
  'pending-older.txt',
])

// Simulate a loadList pass. Aged unlocked scripts enter Pending Deletion
// instead of being wiped. Meta files never appear.
const all = [
  { k: 'locked.json', created: NOW },
  { k: 'pending.json', created: NOW },
  { k: 'harbor-rust-fallout-mad-max-survival.txt', created: parseCreatedMs('2026-11-13T09:32:00') },
  { k: 'trollheim-gnomes-minecraft-devs.txt', created: parseCreatedMs('2026-11-12T13:18:00') },
  { k: 'stormforge-tornadoes-hunt-you.txt', created: parseCreatedMs('2026-11-11T09:26:30') },
  { k: 'growtopia-leaving-steam-december-1.txt', created: parseCreatedMs('2026-11-11T05:50:00') },
]
const keptLocks = {
  'trollheim-gnomes-minecraft-devs.txt': true,
  'stormforge-tornadoes-hunt-you.txt': true,
}
const firstOpen = planRetention(all, keptLocks, {}, NOW)
assert.deepEqual(firstOpen.visible.map((r) => r.k), [
  'trollheim-gnomes-minecraft-devs.txt',
  'stormforge-tornadoes-hunt-you.txt',
  'harbor-rust-fallout-mad-max-survival.txt',
  'growtopia-leaving-steam-december-1.txt',
])
assert.equal(firstOpen.wipe.length, 0)
assert.equal(firstOpen.visible[0].locked && firstOpen.visible[1].locked && !firstOpen.visible[2].locked, true)
assert.equal(firstOpen.visible[2].pending, false)
assert.equal(firstOpen.visible[3].pending, true)
assert.equal(firstOpen.visible[3].pendingSince, NOW)
assert.equal(pendingEntered(firstOpen.pending, 'growtopia-leaving-steam-december-1.txt'), NOW)
assert.equal(firstOpen.dirty, true)

// A later refresh the same day does not restart the 7-day clock.
const saved = parsePending(serializePending(firstOpen.pending))
const again = planRetention(all, keptLocks, saved, NOW + 2 * 3600e3)
assert.equal(again.dirty, false)
assert.equal(again.wipe.length, 0)
assert.equal(pendingEntered(again.pending, 'growtopia-leaving-steam-december-1.txt'), NOW)
assert.equal(again.visible.find((r) => r.k.startsWith('growtopia')).pending, true)


assert.equal(canDelete({ 'a.txt': true }, 'a.txt'), false)
assert.equal(canDelete({ 'a.txt': true }, 'A.TXT'), false)
assert.equal(canDelete({ 'a.txt': true }, 'b.txt'), true)
assert.equal(canDelete({}, 'a.txt'), true)
assert.equal(canDelete({ 'a.txt': true }, ''), false)
assert.equal(canDelete({ 'a.txt': true }, null), false)
assert.equal(canDelete(null, 'a.txt'), true)

// --- pending map I/O ---
assert.equal(pendingEntered({ 'Old.txt': NOW - 1000 }, 'old.txt'), NOW - 1000)
assert.equal(pendingEntered({}, 'a.txt'), null)
assert.equal(pendingEntered(null, 'a.txt'), null)
assert.deepEqual(clearPending({ 'Old.txt': 1, 'keep.txt': 2 }, 'old.txt'), { 'keep.txt': 2 })
assert.equal(stampPending({ 'old.txt': 5 }, 'Old.txt', 9)['old.txt'], 5)
assert.equal(Object.keys(stampPending({ 'old.txt': 5 }, 'Old.txt', 9)).length, 1)
assert.equal(stampPending({}, 'fresh.txt', NOW)['fresh.txt'], NOW)
assert.deepEqual(parsePending('not json'), {})
assert.deepEqual(parsePending(''), {})
assert.deepEqual(parsePending('{"pending":{"a.txt":123},"locked.json":1}'), { 'a.txt': 123 })
assert.deepEqual(parsePending('{"notes.txt":"2026-11-01T00:00:00.000Z","pending.json":99,"bad":"nope"}'), {
  'notes.txt': Date.parse('2026-11-01T00:00:00.000Z'),
})
const round = parsePending(serializePending({ 'b.txt': 2, 'a.txt': 1, 'locked.json': 3 }))
assert.deepEqual(round, { 'a.txt': 1, 'b.txt': 2 })
assert.equal(serializePending(round).startsWith('{\n  "a.txt": 1,'), true)

assert.equal(retention({ k: 'today.txt', created: parseCreatedMs('2026-11-13T09:00:00') }, {}, {}, NOW), 'keep')
assert.equal(retention({ k: 'yday.txt', created: parseCreatedMs('2026-11-12T08:00:00') }, {}, {}, NOW), 'keep')
assert.equal(retention({ k: 'old.txt', created: parseCreatedMs('2026-11-01T08:00:00') }, { 'old.txt': true }, { 'old.txt': NOW - 30 * 864e5 }, NOW), 'keep')
assert.equal(retention({ k: 'old.txt', created: parseCreatedMs('2026-11-09T08:00:00') }, {}, {}, NOW), 'pending')
assert.equal(retention({ k: 'old.txt', created: parseCreatedMs('2026-11-09T08:00:00') }, {}, { 'old.txt': NOW - 6 * 864e5 }, NOW), 'pending')
assert.equal(retention({ k: 'old.txt', created: parseCreatedMs('2026-11-01T08:00:00') }, {}, { 'old.txt': NOW - PENDING_MS }, NOW), 'delete')
assert.equal(retention({ k: 'nodate.txt', created: null }, {}, {}, NOW), 'pending')

assert.equal(pendingDaysLeft(NOW, NOW), 7)
assert.equal(pendingDaysLeft(NOW - 864e5, NOW), 6)
assert.equal(pendingDaysLeft(NOW - (PENDING_MS - 1000), NOW), 1)
assert.equal(pendingDaysLeft(NOW - PENDING_MS, NOW), 0)
assert.equal(pendingDeleteLabel(NOW, NOW), 'Deletes in 7 days')
assert.equal(pendingDeleteLabel(NOW - 6 * 864e5, NOW), 'Deletes in 1 day')
assert.equal(pendingDeleteLabel(NOW - PENDING_MS, NOW), 'Deletes today')

// Fresh script (today) and yesterday stay in the active list.
const fresh = { k: 'fresh.txt', created: parseCreatedMs('2026-11-13T09:32:00') }
const yday = { k: 'yday.txt', created: parseCreatedMs('2026-11-12T18:00:00') }
let plan = planRetention([fresh, yday], {}, {}, NOW)
assert.deepEqual(plan.wipe, [])
assert.deepEqual(plan.visible.map((r) => r.k), ['fresh.txt', 'yday.txt'])
assert.equal(plan.visible.every((r) => !r.pending && !r.locked), true)
assert.equal(plan.dirty, false)

// Created 4 days ago, never opened since: enters Pending Deletion today for a full week.
// (Nov 13 noon ET minus 4 days = Nov 9.)
const fourDays = { k: 'unrecorded.txt', created: parseCreatedMs('2026-11-09T12:00:00') }
plan = planRetention([fourDays], {}, {}, NOW)
assert.deepEqual(plan.wipe, [])
assert.equal(plan.visible.length, 1)
assert.equal(plan.visible[0].pending, true)
assert.equal(plan.visible[0].locked, false)
assert.equal(plan.visible[0].pendingSince, NOW)
assert.equal(pendingDeleteLabel(plan.visible[0].pendingSince, NOW), 'Deletes in 7 days')
let disk = parsePending(serializePending(plan.pending))

// Restart later the same day: still pending, same stamp, not deleted.
plan = planRetention([fourDays], {}, disk, NOW + 5 * 3600e3)
assert.equal(plan.dirty, false)
assert.deepEqual(plan.wipe, [])
assert.equal(plan.visible[0].pending, true)
assert.equal(plan.visible[0].pendingSince, NOW)

// Keep (lock) moves it back to the active list and clears the stamp,
// so the next refresh cannot sweep it into Pending Deletion again.
plan = planRetention([fourDays], { 'unrecorded.txt': true }, disk, NOW + 6 * 3600e3)
assert.deepEqual(plan.wipe, [])
assert.equal(plan.visible[0].locked, true)
assert.equal(plan.visible[0].pending, false)
assert.equal(pendingEntered(plan.pending, 'unrecorded.txt'), null)
assert.equal(plan.dirty, true)
disk = parsePending(serializePending(plan.pending))

// Restart a week later: locked scripts stay put.
plan = planRetention([fourDays], { 'unrecorded.txt': true }, disk, NOW + 10 * 864e5)
assert.deepEqual(plan.wipe, [])
assert.equal(plan.visible.length, 1)
assert.equal(plan.visible[0].locked, true)
assert.equal(plan.visible[0].pending, false)

// Unlocking an old script starts a fresh 7 days, even if it is weeks old.
const ancient = { k: 'ancient.txt', created: parseCreatedMs('2026-10-01T12:00:00') }
plan = planRetention([ancient], {}, {}, NOW)
assert.deepEqual(plan.wipe, [])
assert.equal(plan.visible[0].pending, true)
assert.equal(plan.visible[0].pendingSince, NOW)

// A locked script with a stale expired stamp is kept and the stamp is cleared.
plan = planRetention([ancient], { 'ancient.txt': true }, { 'ancient.txt': NOW - 30 * 864e5 }, NOW)
assert.deepEqual(plan.wipe, [])
assert.equal(plan.visible[0].locked, true)
assert.equal(plan.visible[0].pending, false)
assert.equal(pendingEntered(plan.pending, 'ancient.txt'), null)

// Case-insensitive stamp is not restarted.
plan = planRetention([{ k: 'Old.txt', created: parseCreatedMs('2026-11-01T12:00:00') }], {}, { 'old.txt': NOW - 2 * 864e5 }, NOW)
assert.equal(plan.dirty, false)
assert.equal(plan.wipe.length, 0)
assert.equal(pendingEntered(plan.pending, 'Old.txt'), NOW - 2 * 864e5)
assert.equal(plan.visible[0].pendingSince, NOW - 2 * 864e5)

// Sitting in Pending Deletion for >7 days is cleaned up. Exactly 7×24h is due.
const entered = NOW - 3 * 864e5
plan = planRetention([fourDays], {}, { 'unrecorded.txt': entered }, entered + PENDING_MS)
assert.deepEqual(plan.wipe, ['unrecorded.txt'])
assert.equal(plan.visible.length, 0)
// Stamp stays until the move succeeds, so a failed move does not restart the week.
assert.equal(pendingEntered(plan.pending, 'unrecorded.txt'), entered)
const afterMove = clearPending(plan.pending, 'unrecorded.txt')
assert.equal(pendingEntered(afterMove, 'unrecorded.txt'), null)
// A failed move leaves the stamp, and the next refresh still wants to delete — not a new 7 days.
const retry = planRetention([fourDays], {}, plan.pending, entered + PENDING_MS + 1000)
assert.deepEqual(retry.wipe, ['unrecorded.txt'])
assert.equal(pendingEntered(retry.pending, 'unrecorded.txt'), entered)

plan = planRetention([fourDays], {}, { 'unrecorded.txt': entered }, entered + PENDING_MS - 1000)
assert.deepEqual(plan.wipe, [])
assert.equal(plan.visible[0].pending, true)
assert.equal(pendingDaysLeft(entered, entered + PENDING_MS - 1000), 1)

// While recording, an expired script stays visible and keeps its stamp.
plan = planRetention([fourDays], {}, { 'unrecorded.txt': entered }, entered + PENDING_MS + 864e5, { wipe: false })
assert.deepEqual(plan.wipe, [])
assert.equal(plan.visible[0].pending, true)
assert.equal(pendingEntered(plan.pending, 'unrecorded.txt'), entered)
assert.equal(pendingDeleteLabel(entered, entered + PENDING_MS + 864e5), 'Deletes today')

// A stamp for a file that is gone (manual delete, or already moved) is pruned.
plan = planRetention([], {}, { 'gone.txt': NOW - 864e5 }, NOW)
assert.deepEqual(plan.pending, {})
assert.equal(plan.dirty, true)
assert.deepEqual(plan.wipe, [])

// Recent script with a bogus old stamp stays active and drops the stamp.
plan = planRetention([yday], {}, { 'yday.txt': NOW - 20 * 864e5 }, NOW)
assert.deepEqual(plan.wipe, [])
assert.equal(plan.visible[0].pending, false)
assert.equal(pendingEntered(plan.pending, 'yday.txt'), null)

// No created date is not recent, so it enters Pending Deletion instead of vanishing.
plan = planRetention([{ k: 'nodate.txt', created: null }], {}, {}, NOW)
assert.deepEqual(plan.wipe, [])
assert.equal(plan.visible[0].pending, true)
assert.equal(plan.visible[0].pendingSince, NOW)

console.log('scriptFilter tests passed')
