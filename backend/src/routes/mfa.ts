import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import argon2 from 'argon2'
import { z } from 'zod'
import { getDb } from '../db/client'
import { authenticate } from '../middleware/auth'
import { clearMfa, confirmMfaSetup, consumeMfaCode, replaceRecoveryCodes, startMfaSetup } from '../services/mfa'
import { AuditEventType, logAudit } from '../utils/audit'
import { mfaRetryAfter, recordMfaFailure } from '../utils/loginThrottle'
import { hashSessionId } from '../utils/session'

// Setup straight after signing in doesn't ask for the password again
const RECENT_SIGN_IN_MS = 10 * 60 * 1000

function signedInRecently(request: FastifyRequest): boolean {
  const session = getDb()
    .prepare('SELECT created_at FROM sessions WHERE id = ?')
    .get(hashSessionId(request.cookies['session']!)) as { created_at: string }
  return Date.now() - Date.parse(session.created_at) < RECENT_SIGN_IN_MS
}

function getMfaUser(id: number): { password_hash: string; mfa_secret: string | null; mfa_required: number } {
  return getDb().prepare('SELECT password_hash, mfa_secret, mfa_required FROM users WHERE id = ?').get(id) as {
    password_hash: string
    mfa_secret: string | null
    mfa_required: number
  }
}

function audit(request: FastifyRequest, eventType: AuditEventType): void {
  const user = request.user!
  logAudit({
    userId: user.id,
    username: user.username,
    eventType,
    entityType: 'user',
    entityId: user.id,
    ipAddress: request.ip,
  })
}

/** Sends an error and returns false unless the password (and code, if given) are right. */
async function reauthenticate(request: FastifyRequest, reply: FastifyReply, password: string, code?: string): Promise<boolean> {
  const user = request.user!
  const retryAfter = mfaRetryAfter(user.id)
  if (retryAfter > 0) {
    reply.code(429).header('Retry-After', String(retryAfter)).send({ error: 'Too many failed attempts. Try again later.' })
    return false
  }
  const valid =
    (await argon2.verify(getMfaUser(user.id).password_hash, password)) &&
    (code === undefined || consumeMfaCode(user.id, code) !== null)
  if (!valid) {
    recordMfaFailure(user.id)
    reply.code(403).send({ error: code === undefined ? 'Password is incorrect' : 'Password or code is incorrect' })
  }
  return valid
}

export async function mfaRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/auth/mfa', { preHandler: authenticate }, async (request, reply) => {
    const user = getMfaUser(request.user!.id)
    const { count } = getDb()
      .prepare('SELECT COUNT(*) as count FROM mfa_recovery_codes WHERE user_id = ?')
      .get(request.user!.id) as { count: number }
    return reply.send({
      enabled: user.mfa_secret !== null,
      required: user.mfa_required === 1,
      recoveryCodesLeft: count,
      needsPassword: !signedInRecently(request),
    })
  })

  app.post('/api/auth/mfa/setup', { preHandler: authenticate }, async (request, reply) => {
    const body = z.object({ password: z.string().optional() }).safeParse(request.body ?? {})
    if (!body.success) return reply.code(400).send({ error: 'Invalid input' })
    if (getMfaUser(request.user!.id).mfa_secret) {
      return reply.code(400).send({ error: 'Two-factor authentication is already on' })
    }
    if (!signedInRecently(request) && !(await reauthenticate(request, reply, body.data.password ?? ''))) return reply
    return reply.send(startMfaSetup(request.user!.id, request.user!.username))
  })

  app.post('/api/auth/mfa/enable', { preHandler: authenticate }, async (request, reply) => {
    const body = z.object({ code: z.string().max(64) }).safeParse(request.body)
    if (!body.success) return reply.code(400).send({ error: 'Invalid input' })
    const userId = request.user!.id
    if (getMfaUser(userId).mfa_secret) {
      return reply.code(400).send({ error: 'Two-factor authentication is already on' })
    }

    const recoveryCodes = confirmMfaSetup(userId, body.data.code)
    if (!recoveryCodes) return reply.code(400).send({ error: "That code isn't right. Check your app and try again." })

    // Other devices signed in with just a password, so they must sign in again
    getDb()
      .prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?')
      .run(userId, hashSessionId(request.cookies['session']!))
    audit(request, 'user.mfa_enabled')
    return reply.send({ recoveryCodes })
  })

  const reauthSchema = z.object({ password: z.string(), code: z.string().max(64) })

  app.post('/api/auth/mfa/disable', { preHandler: authenticate }, async (request, reply) => {
    const body = reauthSchema.safeParse(request.body)
    if (!body.success) return reply.code(400).send({ error: 'Invalid input' })
    const user = getMfaUser(request.user!.id)
    if (user.mfa_required) return reply.code(403).send({ error: 'An admin requires two-factor authentication for your account' })
    if (!user.mfa_secret) return reply.code(400).send({ error: 'Two-factor authentication is not on' })
    if (!(await reauthenticate(request, reply, body.data.password, body.data.code))) return reply

    clearMfa(request.user!.id)
    audit(request, 'user.mfa_disabled')
    return reply.send({ ok: true })
  })

  app.post('/api/auth/mfa/recovery-codes', { preHandler: authenticate }, async (request, reply) => {
    const body = reauthSchema.safeParse(request.body)
    if (!body.success) return reply.code(400).send({ error: 'Invalid input' })
    if (!(await reauthenticate(request, reply, body.data.password, body.data.code))) return reply

    const recoveryCodes = replaceRecoveryCodes(request.user!.id)
    audit(request, 'user.mfa_recovery_codes_replaced')
    return reply.send({ recoveryCodes })
  })
}
