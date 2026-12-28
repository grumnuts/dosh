import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import argon2 from 'argon2'
import { nanoid } from 'nanoid'
import { z } from 'zod'
import { getDb, hasUsers } from '../db/client'
import { AuditDetails, logAudit } from '../utils/audit'
import { authenticate, AuthUser, UserRole } from '../middleware/auth'
import { consumeMfaCode, createChallenge, deleteChallenge, getChallenge } from '../services/mfa'
import { loginRetryAfter, mfaRetryAfter, recordLoginFailure, recordMfaFailure } from '../utils/loginThrottle'
import { hashSessionId } from '../utils/session'
import { recordBudgetChange } from '../services/budget'

const SESSION_DAYS = 90

// Verified against when the username doesn't exist, so unknown and known users take the same time
let dummyHash: Promise<string> | undefined
const getDummyHash = (): Promise<string> => (dummyHash ??= argon2.hash('dosh-timing-equaliser'))

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
})

const LOGIN_COLUMNS = 'id, username, password_hash, role, mfa_secret, mfa_required'

interface LoginUser {
  id: number
  username: string
  password_hash: string
  role: UserRole
  mfa_secret: string | null
  mfa_required: number
}

function startSession(request: FastifyRequest, reply: FastifyReply, user: LoginUser, details?: AuditDetails): FastifyReply {
  const db = getDb()
  const sessionId = nanoid(48)
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const now = new Date().toISOString()

  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now)

  db.prepare(
    'INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
  ).run(hashSessionId(sessionId), user.id, expiresAt, now)

  logAudit({
    userId: user.id,
    username: user.username,
    eventType: 'user.login',
    entityType: 'user',
    entityId: user.id,
    details,
    ipAddress: request.ip,
  })

  const authUser: AuthUser = {
    id: user.id,
    username: user.username,
    role: user.role,
    mfaSetupRequired: user.mfa_required === 1 && !user.mfa_secret,
  }
  return reply
    .setCookie('session', sessionId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: request.protocol === 'https',
      path: '/',
      expires: new Date(expiresAt),
    })
    .send({ ok: true, user: authUser })
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  // Check if initial setup is needed
  app.get('/api/setup/status', async (_req, reply) => {
    return reply.send({ needsSetup: !hasUsers() })
  })

  // Create the first user (only allowed when no users exist)
  app.post('/api/setup/init', async (request, reply) => {
    if (hasUsers()) {
      return reply.code(403).send({ error: 'Setup already complete' })
    }

    const body = z
      .object({
        username: z.string().min(2).max(64),
        password: z.string().min(8),
      })
      .safeParse(request.body)

    if (!body.success) {
      return reply.code(400).send({ error: 'Invalid input', issues: body.error.issues })
    }

    const db = getDb()
    const hash = await argon2.hash(body.data.password)
    const now = new Date().toISOString()

    // Re-check after the await: concurrent setup requests could all have passed the first check.
    // Everything from here to COMMIT is synchronous, so no other request can interleave.
    if (hasUsers()) {
      return reply.code(403).send({ error: 'Setup already complete' })
    }
    db.exec('BEGIN IMMEDIATE')
    const result = db
      .prepare(
        "INSERT INTO users (username, password_hash, role, created_at) VALUES (?, ?, 'admin', ?)",
      )
      .run(body.data.username, hash, now)

    const userId = result.lastInsertRowid as number

    // Create default accounts
    db.prepare(
      `INSERT INTO accounts (name, type, starting_balance, sort_order, created_at, updated_at)
       VALUES (?, ?, 0, ?, ?, ?)`,
    ).run('Spending', 'transactional', 0, now, now)

    const emergency = db.prepare(
      `INSERT INTO accounts (name, type, starting_balance, sort_order, created_at, updated_at)
       VALUES (?, ?, 0, ?, ?, ?)`,
    ).run('Emergency', 'savings', 1, now, now)

    // Savings accounts get a linked category in the Savings group, as when created from the Ledger
    const savingsGroup = db.prepare('SELECT id FROM budget_groups WHERE is_savings = 1 LIMIT 1').get() as { id: number } | undefined
    if (savingsGroup) {
      const cat = db.prepare(
        `INSERT INTO budget_categories (group_id, name, budgeted_amount, period, linked_account_id, is_system, sort_order, created_at, updated_at)
         VALUES (?, 'Emergency', 0, 'monthly', ?, 1, 0, ?, ?)`,
      ).run(savingsGroup.id, emergency.lastInsertRowid, now, now)
      recordBudgetChange(cat.lastInsertRowid as number, 0, 'monthly', userId)
    }
    db.exec('COMMIT')

    logAudit({
      userId,
      username: body.data.username,
      eventType: 'user.created',
      entityType: 'user',
      entityId: userId,
      details: { username: body.data.username, isFirstUser: true },
      ipAddress: request.ip,
    })

    return reply.code(201).send({ ok: true })
  })

  app.post('/api/auth/login', async (request, reply) => {
    const body = loginSchema.safeParse(request.body)
    if (!body.success) {
      return reply.code(400).send({ error: 'Invalid input' })
    }

    const retryAfter = loginRetryAfter(request.ip, body.data.username)
    if (retryAfter > 0) {
      return reply
        .code(429)
        .header('Retry-After', String(retryAfter))
        .send({ error: 'Too many failed login attempts. Try again later.' })
    }

    const db = getDb()
    const user = db
      .prepare(`SELECT ${LOGIN_COLUMNS} FROM users WHERE username = ?`)
      .get(body.data.username) as LoginUser | undefined

    if (!user) {
      await argon2.verify(await getDummyHash(), body.data.password)
      recordLoginFailure(request.ip, body.data.username)
      // Don't record the typed username: people sometimes type their password into that field
      logAudit({
        userId: null,
        username: '(unknown)',
        eventType: 'user.login_failed',
        details: { reason: 'unknown_user' },
        ipAddress: request.ip,
      })
      return reply.code(401).send({ error: 'Invalid credentials' })
    }

    const valid = await argon2.verify(user.password_hash, body.data.password)
    if (!valid) {
      recordLoginFailure(request.ip, body.data.username)
      logAudit({
        userId: user.id,
        username: user.username,
        eventType: 'user.login_failed',
        entityType: 'user',
        entityId: user.id,
        details: { reason: 'wrong_password' },
        ipAddress: request.ip,
      })
      return reply.code(401).send({ error: 'Invalid credentials' })
    }

    if (user.mfa_secret) {
      return reply.send({ mfaRequired: true, challenge: createChallenge(user.id, user.password_hash) })
    }
    return startSession(request, reply, user)
  })

  // Second sign-in step: an authenticator or recovery code, with the challenge from the first step
  app.post('/api/auth/mfa/verify', async (request, reply) => {
    const body = z.object({ challenge: z.string().max(100), code: z.string().max(64) }).safeParse(request.body)
    if (!body.success) return reply.code(400).send({ error: 'Invalid input' })

    const challenge = getChallenge(body.data.challenge)
    const user = challenge && (getDb().prepare(`SELECT ${LOGIN_COLUMNS} FROM users WHERE id = ?`).get(challenge.userId) as LoginUser | undefined)
    // The password or MFA may have changed since the first step
    if (!user || user.password_hash !== challenge.passwordHash || !user.mfa_secret) {
      return reply.code(401).send({ error: 'Sign-in expired. Enter your password again.', expired: true })
    }

    const retryAfter = Math.max(mfaRetryAfter(user.id), loginRetryAfter(request.ip, user.username))
    if (retryAfter > 0) {
      return reply
        .code(429)
        .header('Retry-After', String(retryAfter))
        .send({ error: 'Too many failed login attempts. Try again later.' })
    }

    const method = consumeMfaCode(user.id, body.data.code)
    if (!method) {
      recordMfaFailure(user.id)
      recordLoginFailure(request.ip, user.username)
      logAudit({
        userId: user.id,
        username: user.username,
        eventType: 'user.login_failed',
        entityType: 'user',
        entityId: user.id,
        details: { reason: 'wrong_mfa_code' },
        ipAddress: request.ip,
      })
      return reply.code(401).send({ error: 'Invalid code' })
    }

    deleteChallenge(body.data.challenge)
    return startSession(request, reply, user, { mfa: method })
  })

  app.post('/api/auth/logout', { preHandler: authenticate }, async (request, reply) => {
    const sessionId = request.cookies['session']
    if (sessionId) {
      const db = getDb()
      db.prepare('DELETE FROM sessions WHERE id = ?').run(hashSessionId(sessionId))
    }

    logAudit({
      userId: request.user!.id,
      username: request.user!.username,
      eventType: 'user.logout',
      entityType: 'user',
      entityId: request.user!.id,
      ipAddress: request.ip,
    })

    reply.clearCookie('session', { path: '/' }).send({ ok: true })
  })

  app.get('/api/auth/me', { preHandler: authenticate }, async (request, reply) => {
    return reply.send({ user: request.user })
  })
}
