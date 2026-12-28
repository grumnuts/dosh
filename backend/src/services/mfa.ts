import crypto from 'crypto'
import { nanoid } from 'nanoid'
import { getDb } from '../db/client'
import { base32Encode, decryptSecret, encryptSecret, matchTotpStep } from '../utils/totp'

const RECOVERY_CODE_COUNT = 10
const CHALLENGE_MS = 5 * 60 * 1000

const normaliseCode = (code: string): string => code.replace(/[\s-]/g, '').toUpperCase()

// Codes hold 80 random bits, so a plain hash is enough. Not keyed with SECRET_KEY, so they still
// work if that changes and the authenticator secret can no longer be read.
const hashRecoveryCode = (code: string): string =>
  crypto.createHash('sha256').update(normaliseCode(code)).digest('hex')

/** Creates a secret that only takes effect once the user confirms a code from it. */
export function startMfaSetup(userId: number, username: string): { secret: string; uri: string } {
  const raw = crypto.randomBytes(20)
  getDb().prepare('UPDATE users SET mfa_pending_secret = ? WHERE id = ?').run(encryptSecret(raw), userId)
  const secret = base32Encode(raw)
  return {
    secret,
    uri: `otpauth://totp/Dosh:${encodeURIComponent(username)}?secret=${secret}&issuer=Dosh&algorithm=SHA1&digits=6&period=30`,
  }
}

export function replaceRecoveryCodes(userId: number): string[] {
  const db = getDb()
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () =>
    base32Encode(crypto.randomBytes(10)).replace(/(.{4})(?=.)/g, '$1-'),
  )
  db.prepare('DELETE FROM mfa_recovery_codes WHERE user_id = ?').run(userId)
  const insert = db.prepare('INSERT INTO mfa_recovery_codes (user_id, code_hash) VALUES (?, ?)')
  for (const code of codes) insert.run(userId, hashRecoveryCode(code))
  return codes
}

/** Turns MFA on if the code matches the pending secret. Returns the recovery codes, or null. */
export function confirmMfaSetup(userId: number, code: string): string[] | null {
  const db = getDb()
  const user = db.prepare('SELECT mfa_pending_secret FROM users WHERE id = ?').get(userId) as { mfa_pending_secret: string | null }
  const secret = user.mfa_pending_secret && decryptSecret(user.mfa_pending_secret)
  const step = secret ? matchTotpStep(secret, normaliseCode(code)) : null
  if (step === null) return null

  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare(
      'UPDATE users SET mfa_secret = mfa_pending_secret, mfa_pending_secret = NULL, mfa_last_step = ? WHERE id = ?',
    ).run(step, userId)
    const codes = replaceRecoveryCodes(userId)
    db.exec('COMMIT')
    return codes
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

/** Checks and uses up an authenticator or recovery code. Each works once. */
export function consumeMfaCode(userId: number, code: string): 'totp' | 'recovery' | null {
  const db = getDb()
  const normalised = normaliseCode(code)
  const user = db.prepare('SELECT mfa_secret FROM users WHERE id = ?').get(userId) as { mfa_secret: string | null } | undefined
  if (!user?.mfa_secret) return null

  const secret = decryptSecret(user.mfa_secret)
  const step = secret && matchTotpStep(secret, normalised)
  if (step) {
    const used = db.prepare('UPDATE users SET mfa_last_step = ? WHERE id = ? AND mfa_last_step < ?').run(step, userId, step)
    return used.changes === 1 ? 'totp' : null
  }

  const removed = db
    .prepare('DELETE FROM mfa_recovery_codes WHERE user_id = ? AND code_hash = ?')
    .run(userId, hashRecoveryCode(normalised))
  return removed.changes === 1 ? 'recovery' : null
}

export function clearMfa(userId: number): void {
  const db = getDb()
  db.prepare('UPDATE users SET mfa_secret = NULL, mfa_pending_secret = NULL, mfa_last_step = 0 WHERE id = ?').run(userId)
  db.prepare('DELETE FROM mfa_recovery_codes WHERE user_id = ?').run(userId)
}

// Proof that the password step succeeded. Kept apart from sessions so it can't be used as one.
interface Challenge {
  userId: number
  passwordHash: string
  expiresAt: number
}
const challenges = new Map<string, Challenge>()

export function createChallenge(userId: number, passwordHash: string): string {
  const now = Date.now()
  for (const [id, c] of challenges) if (c.expiresAt <= now) challenges.delete(id)
  const id = nanoid(48)
  challenges.set(id, { userId, passwordHash, expiresAt: now + CHALLENGE_MS })
  return id
}

export function getChallenge(id: string): Challenge | undefined {
  const challenge = challenges.get(id)
  return challenge && challenge.expiresAt > Date.now() ? challenge : undefined
}

export function deleteChallenge(id: string): void {
  challenges.delete(id)
}
