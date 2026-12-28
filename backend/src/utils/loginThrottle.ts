// In-memory failed-login throttle. Per-IP limits a single attacker; the higher per-username
// limit caps distributed guessing without letting one IP lock the owner out.
const WINDOW_MS = 15 * 60 * 1000
const MAX_PER_IP = 10
const MAX_PER_USERNAME = 50
// Second-step attempts need the right password first, so a strict limit can't be used to lock people out
const MAX_MFA_PER_USER = 10

const failures = new Map<string, { count: number; resetAt: number }>()

function countFor(key: string, now: number): number {
  const entry = failures.get(key)
  if (!entry || entry.resetAt <= now) return 0
  return entry.count
}

function bump(key: string, now: number): void {
  const entry = failures.get(key)
  if (!entry || entry.resetAt <= now) {
    failures.set(key, { count: 1, resetAt: now + WINDOW_MS })
  } else {
    entry.count++
  }
}

/** Seconds until the caller may retry, or 0 if not throttled. */
export function loginRetryAfter(ip: string, username: string): number {
  const now = Date.now()
  const blocked = [`ip:${ip}`, `user:${username.toLowerCase()}`].filter((key, i) =>
    countFor(key, now) >= (i === 0 ? MAX_PER_IP : MAX_PER_USERNAME),
  )
  if (blocked.length === 0) return 0
  return Math.ceil((Math.max(...blocked.map((k) => failures.get(k)!.resetAt)) - now) / 1000)
}

export function recordLoginFailure(ip: string, username: string): void {
  const now = Date.now()
  if (failures.size > 10_000) {
    for (const [key, entry] of failures) if (entry.resetAt <= now) failures.delete(key)
  }
  bump(`ip:${ip}`, now)
  bump(`user:${username.toLowerCase()}`, now)
}

/** Seconds until the user may try another MFA code or password confirmation, or 0. */
export function mfaRetryAfter(userId: number): number {
  const now = Date.now()
  const key = `mfa:${userId}`
  return countFor(key, now) >= MAX_MFA_PER_USER ? Math.ceil((failures.get(key)!.resetAt - now) / 1000) : 0
}

export function recordMfaFailure(userId: number): void {
  bump(`mfa:${userId}`, Date.now())
}
