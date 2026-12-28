import { FastifyInstance } from 'fastify'
import argon2 from 'argon2'
import { z } from 'zod'
import { getDb } from '../db/client'
import { authenticate, UserRole } from '../middleware/auth'
import { clearMfa } from '../services/mfa'
import { logAudit } from '../utils/audit'
import { hashSessionId } from '../utils/session'

function countAdmins(): number {
  const row = getDb()
    .prepare("SELECT COUNT(*) as count FROM users WHERE role = 'admin'")
    .get() as { count: number }
  return row.count
}

export async function userRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/users', { preHandler: authenticate }, async (_req, reply) => {
    const db = getDb()
    const users = db
      .prepare(
        `SELECT id, username, role, created_at, mfa_secret IS NOT NULL AS mfa_enabled, mfa_required
         FROM users ORDER BY username`,
      )
      .all() as Array<{ mfa_enabled: number; mfa_required: number }>
    return reply.send(users.map((u) => ({ ...u, mfa_enabled: u.mfa_enabled === 1, mfa_required: u.mfa_required === 1 })))
  })

  app.post('/api/users', { preHandler: authenticate }, async (request, reply) => {
    const body = z
      .object({
        username: z.string().min(2).max(64),
        password: z.string().min(8),
        role: z.enum(['admin', 'readonly']).default('admin'),
      })
      .safeParse(request.body)

    if (!body.success) {
      return reply.code(400).send({ error: 'Invalid input', issues: body.error.issues })
    }

    const db = getDb()
    const existing = db
      .prepare('SELECT id FROM users WHERE username = ?')
      .get(body.data.username)
    if (existing) {
      return reply.code(409).send({ error: 'Username already taken' })
    }

    const hash = await argon2.hash(body.data.password)
    const now = new Date().toISOString()
    const result = db
      .prepare(
        'INSERT INTO users (username, password_hash, role, created_at, created_by) VALUES (?, ?, ?, ?, ?)',
      )
      .run(body.data.username, hash, body.data.role, now, request.user!.id)

    const newId = result.lastInsertRowid as number

    logAudit({
      userId: request.user!.id,
      username: request.user!.username,
      eventType: 'user.created',
      entityType: 'user',
      entityId: newId,
      details: { username: body.data.username, role: body.data.role },
      ipAddress: request.ip,
    })

    return reply.code(201).send({ id: newId, username: body.data.username, role: body.data.role })
  })

  app.put('/api/users/:id/password', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const body = z.object({ password: z.string().min(8), currentPassword: z.string().optional() }).safeParse(request.body)

    if (!body.success) {
      return reply.code(400).send({ error: 'Invalid input' })
    }

    const db = getDb()
    const user = db.prepare('SELECT id, username, password_hash FROM users WHERE id = ?').get(id) as
      | { id: number; username: string; password_hash: string }
      | undefined

    if (!user) return reply.code(404).send({ error: 'User not found' })

    // Changing your own password requires the current one, so a stolen session can't lock the owner out
    if (user.id === request.user!.id) {
      const valid = body.data.currentPassword !== undefined && await argon2.verify(user.password_hash, body.data.currentPassword)
      if (!valid) return reply.code(403).send({ error: 'Current password is incorrect' })
    }

    const hash = await argon2.hash(body.data.password)
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, id)

    // Invalidate all sessions for this user (security: force re-login)
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id)

    logAudit({
      userId: request.user!.id,
      username: request.user!.username,
      eventType: 'user.password_changed',
      entityType: 'user',
      entityId: user.id,
      details: { targetUsername: user.username },
      ipAddress: request.ip,
    })

    return reply.send({ ok: true })
  })

  app.put('/api/users/:id/role', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const userId = parseInt(id, 10)
    const body = z.object({ role: z.enum(['admin', 'readonly']) }).safeParse(request.body)

    if (!body.success) {
      return reply.code(400).send({ error: 'Invalid input' })
    }

    const db = getDb()
    const target = db
      .prepare('SELECT id, username, role FROM users WHERE id = ?')
      .get(userId) as { id: number; username: string; role: UserRole } | undefined

    if (!target) return reply.code(404).send({ error: 'User not found' })

    if (target.role === 'admin' && body.data.role === 'readonly' && countAdmins() <= 1) {
      return reply.code(400).send({ error: 'Cannot demote the last admin' })
    }

    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(body.data.role, userId)

    // If demoting to readonly, invalidate sessions so write access drops immediately
    if (body.data.role === 'readonly') {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
    }

    logAudit({
      userId: request.user!.id,
      username: request.user!.username,
      eventType: 'user.role_changed',
      entityType: 'user',
      entityId: target.id,
      details: { targetUsername: target.username, from: target.role, to: body.data.role },
      ipAddress: request.ip,
    })

    return reply.send({ ok: true })
  })

  app.put('/api/users/:id/mfa-required', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const body = z.object({ required: z.boolean() }).safeParse(request.body)
    if (!body.success) return reply.code(400).send({ error: 'Invalid input' })

    const db = getDb()
    const target = db.prepare('SELECT id, username, mfa_secret FROM users WHERE id = ?').get(id) as
      | { id: number; username: string; mfa_secret: string | null }
      | undefined
    if (!target) return reply.code(404).send({ error: 'User not found' })

    db.prepare('UPDATE users SET mfa_required = ? WHERE id = ?').run(body.data.required ? 1 : 0, target.id)

    // Sign them out so setup is prompted now, not when a 90-day session ends. The admin making
    // the change stays signed in and goes straight to setup if it's their own account.
    if (body.data.required && !target.mfa_secret) {
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(target.id, hashSessionId(request.cookies['session']!))
    }

    logAudit({
      userId: request.user!.id,
      username: request.user!.username,
      eventType: 'user.mfa_requirement_changed',
      entityType: 'user',
      entityId: target.id,
      details: { targetUsername: target.username, required: body.data.required },
      ipAddress: request.ip,
    })

    return reply.send({ ok: true })
  })

  // For someone who has lost their authenticator and recovery codes
  app.delete('/api/users/:id/mfa', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const db = getDb()
    const target = db.prepare('SELECT id, username FROM users WHERE id = ?').get(id) as { id: number; username: string } | undefined
    if (!target) return reply.code(404).send({ error: 'User not found' })
    // Your own needs your password and a code, so a stolen session can't remove it
    if (target.id === request.user!.id) {
      return reply.code(400).send({ error: 'Turn off your own two-factor authentication from the Two-Factor Authentication section' })
    }

    clearMfa(target.id)
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id)

    logAudit({
      userId: request.user!.id,
      username: request.user!.username,
      eventType: 'user.mfa_reset',
      entityType: 'user',
      entityId: target.id,
      details: { targetUsername: target.username },
      ipAddress: request.ip,
    })

    return reply.send({ ok: true })
  })

  app.delete('/api/users/:id', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const userId = parseInt(id, 10)

    if (userId === request.user!.id) {
      return reply.code(400).send({ error: 'Cannot delete your own account' })
    }

    const db = getDb()
    const user = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(userId) as
      | { id: number; username: string; role: UserRole }
      | undefined

    if (!user) return reply.code(404).send({ error: 'User not found' })

    if (user.role === 'admin' && countAdmins() <= 1) {
      return reply.code(400).send({ error: 'Cannot delete the last admin' })
    }

    // Null out references first — FKs are NO ACTION so a direct DELETE would
    // fail for any user with audit_log / transactions / budget_history /
    // created_by references. The audit_log keeps the username as text.
    db.prepare('BEGIN').run()
    try {
      db.prepare('UPDATE audit_log SET user_id = NULL WHERE user_id = ?').run(userId)
      db.prepare('UPDATE transactions SET created_by = NULL WHERE created_by = ?').run(userId)
      db.prepare('UPDATE budget_history SET created_by = NULL WHERE created_by = ?').run(userId)
      db.prepare('UPDATE budget_rollovers SET created_by = NULL WHERE created_by = ?').run(userId)
      db.prepare('UPDATE users SET created_by = NULL WHERE created_by = ?').run(userId)
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
      db.prepare('DELETE FROM users WHERE id = ?').run(userId)
      db.prepare('COMMIT').run()
    } catch (err) {
      db.prepare('ROLLBACK').run()
      throw err
    }

    logAudit({
      userId: request.user!.id,
      username: request.user!.username,
      eventType: 'user.deleted',
      entityType: 'user',
      entityId: userId,
      details: { username: user.username },
      ipAddress: request.ip,
    })

    return reply.send({ ok: true })
  })
}
