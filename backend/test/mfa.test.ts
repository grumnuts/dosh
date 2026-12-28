import assert from 'node:assert/strict'
import { spawn, spawnSync, ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, test } from 'node:test'
import { decryptSecret, encryptSecret, matchTotpStep, totpAt } from '../src/utils/totp'

// Runs the real server against a temporary database
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dosh-mfa-'))
const dbPath = path.join(dir, 'test.db')
const root = path.join(__dirname, '..')
const port = 20000 + Math.floor(Math.random() * 20000)
const url = `http://127.0.0.1:${port}`
const PASSWORD = 'password123'
const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', DB_PATH: dbPath, LOG_LEVEL: 'silent', SECRET_KEY: 'test-key' }
let server: ChildProcess
let ip = 1

interface Res { status: number; body: any; cookie: string }

// Each sign-in gets its own forwarded IP so the per-IP throttle doesn't interfere
async function call(method: string, p: string, body?: unknown, cookie = '', from = `10.9.0.${ip}`): Promise<Res> {
  const res = await fetch(url + p, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Cookie: cookie, 'X-Forwarded-For': from },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  return {
    status: res.status,
    body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text,
    cookie: (res.headers.get('set-cookie') ?? '').split(';')[0],
  }
}
const login = (username: string): Promise<Res> => { ip++; return call('POST', '/api/auth/login', { username, password: PASSWORD }) }
const query = (sql: string, ...args: any[]): any => { const db = new DatabaseSync(dbPath); try { return db.prepare(sql).get(...args) } finally { db.close() } }
const run = (sql: string, ...args: any[]): void => { const db = new DatabaseSync(dbPath); try { db.prepare(sql).run(...args) } finally { db.close() } }

function base32Decode(s: string): Buffer {
  let bits = ''
  for (const c of s) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')
  return Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))
}
const step = (): number => Math.floor(Date.now() / 30000)
const codeFor = (secret: string, offset = 0): string => totpAt(base32Decode(secret), step() + offset)
/** Forget which codes were used, so a test needn't wait 30 seconds for the next one */
const allowReuse = (username: string): void => run('UPDATE users SET mfa_last_step = 0 WHERE username = ?', username)

async function addUser(admin: string, username: string, role = 'admin'): Promise<number> {
  const res = await call('POST', '/api/users', { username, password: PASSWORD, role }, admin)
  assert.equal(res.status, 201)
  return res.body.id
}
async function enrol(cookie: string): Promise<{ secret: string; codes: string[] }> {
  const setup = await call('POST', '/api/auth/mfa/setup', {}, cookie)
  assert.equal(setup.status, 200, JSON.stringify(setup.body))
  const enabled = await call('POST', '/api/auth/mfa/enable', { code: codeFor(setup.body.secret) }, cookie)
  assert.equal(enabled.status, 200, JSON.stringify(enabled.body))
  return { secret: setup.body.secret, codes: enabled.body.recoveryCodes }
}

let admin = ''
before(async () => {
  server = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], { cwd: root, env, stdio: 'ignore' })
  for (let i = 0; i < 80; i++) {
    try { await fetch(url + '/api/setup/status'); break } catch { await new Promise((r) => setTimeout(r, 100)) }
  }
  await call('POST', '/api/setup/init', { username: 'boss', password: PASSWORD })
  admin = (await login('boss')).cookie
})
after(() => { server.kill(); fs.rmSync(dir, { recursive: true, force: true }) })

test('codes match the RFC 6238 test vectors', () => {
  const secret = Buffer.from('12345678901234567890')
  const vectors: Array<[number, string]> = [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']]
  for (const [time, code] of vectors) assert.equal(totpAt(secret, Math.floor(time / 30)), code)
  assert.equal(matchTotpStep(secret, totpAt(secret, 100), 101 * 30000), 100)
  assert.equal(matchTotpStep(secret, totpAt(secret, 100), 102 * 30000), null)
  assert.equal(matchTotpStep(secret, '12345', 0), null)
})

test('secrets are encrypted and tampering is detected', () => {
  const secret = Buffer.from('12345678901234567890')
  const stored = encryptSecret(secret)
  assert.ok(!Buffer.from(stored, 'base64').includes(secret))
  assert.deepEqual(decryptSecret(stored), secret)
  const bad = Buffer.from(stored, 'base64'); bad[bad.length - 1] ^= 1
  assert.equal(decryptSecret(bad.toString('base64')), null)
})

test('sign-in needs a code, which works once, and the challenge is not a session', async () => {
  await addUser(admin, 'alice')
  const other = (await login('alice')).cookie
  const cookie = (await login('alice')).cookie
  const { secret, codes } = await enrol(cookie)
  assert.equal(codes.length, 10)
  assert.equal((await call('GET', '/api/auth/me', undefined, cookie)).status, 200)
  assert.equal((await call('GET', '/api/auth/me', undefined, other)).status, 401, 'other devices are signed out')

  const stored = query("SELECT mfa_secret FROM users WHERE username = 'alice'").mfa_secret
  assert.ok(!stored.includes(secret))

  const first = await login('alice')
  assert.equal(first.body.mfaRequired, true)
  assert.equal(first.cookie, '')
  assert.equal(first.body.user, undefined)
  const { challenge } = first.body
  assert.equal((await call('GET', '/api/accounts', undefined, `session=${challenge}`)).status, 401)

  assert.equal((await call('POST', '/api/auth/mfa/verify', { challenge, code: '000000' })).status, 401)
  assert.equal((await call('POST', '/api/auth/mfa/verify', { challenge, code: codeFor(secret) })).status, 401, 'the setup code cannot be replayed')
  allowReuse('alice')
  const done = await call('POST', '/api/auth/mfa/verify', { challenge, code: codeFor(secret) })
  assert.equal(done.status, 200)
  assert.equal((await call('GET', '/api/auth/me', undefined, done.cookie)).body.user.username, 'alice')
  allowReuse('alice')
  assert.equal((await call('POST', '/api/auth/mfa/verify', { challenge, code: codeFor(secret) })).status, 401, 'a challenge works once')

  const again = (await login('alice')).body.challenge
  assert.equal((await call('POST', '/api/auth/mfa/verify', { challenge: again, code: codes[0].toLowerCase().replaceAll('-', ' ') })).status, 200)
  const third = (await login('alice')).body.challenge
  assert.equal((await call('POST', '/api/auth/mfa/verify', { challenge: third, code: codes[0] })).status, 401, 'a recovery code works once')
})

test('two simultaneous uses of one code give one session', async () => {
  await addUser(admin, 'race')
  const { secret } = await enrol((await login('race')).cookie)
  allowReuse('race')
  const [a, b] = [(await login('race')).body.challenge, (await login('race')).body.challenge]
  const code = codeFor(secret)
  const res = await Promise.all([a, b].map((challenge) => call('POST', '/api/auth/mfa/verify', { challenge, code })))
  assert.deepEqual(res.map((r) => r.status).sort(), [200, 401])
})

test('a password change cancels a sign-in in progress', async () => {
  const id = await addUser(admin, 'pat')
  const { codes } = await enrol((await login('pat')).cookie)
  const { challenge } = (await login('pat')).body
  assert.equal((await call('PUT', `/api/users/${id}/password`, { password: 'another-password' }, admin)).status, 200)
  const res = await call('POST', '/api/auth/mfa/verify', { challenge, code: codes[0] })
  assert.equal(res.status, 401)
  assert.equal(res.body.expired, true)
})

test('wrong codes are limited per user, even from different addresses', async () => {
  await addUser(admin, 'victim')
  const { codes } = await enrol((await login('victim')).cookie)
  const { challenge } = (await login('victim')).body
  for (let i = 0; i < 10; i++) {
    assert.equal((await call('POST', '/api/auth/mfa/verify', { challenge, code: '000000' }, '', `10.8.0.${i}`)).status, 401)
  }
  assert.equal((await call('POST', '/api/auth/mfa/verify', { challenge, code: codes[0] }, '', '10.8.1.1')).status, 429)
})

for (const role of ['admin', 'readonly']) {
  test(`a required ${role} user can only set up MFA until it is done`, async () => {
    const name = `req-${role}`
    const id = await addUser(admin, name, role)
    const old = (await login(name)).cookie
    assert.equal((await call('PUT', `/api/users/${id}/mfa-required`, { required: true }, admin)).status, 200)
    assert.equal((await call('GET', '/api/auth/me', undefined, old)).status, 401, 'signed out')

    const signIn = await login(name)
    assert.equal(signIn.body.user.mfaSetupRequired, true)
    assert.equal(signIn.body.user.role, role)
    const { cookie } = signIn
    for (const p of ['/api/accounts', '/api/transactions', '/api/payees', '/api/users', '/api/settings', '/api/auth/mfa/../../accounts', '/api/accounts?x=/api/auth/mfa']) {
      assert.equal((await call('GET', p, undefined, cookie)).status === 200, false, p)
    }
    assert.equal((await call('GET', '/api/accounts', undefined, cookie)).status, 403)
    assert.equal((await call('PUT', `/api/users/${id}/mfa-required`, { required: false }, cookie)).status, 403)
    assert.equal((await call('GET', '/api/auth/mfa', undefined, cookie)).body.required, true)

    const { codes } = await enrol(cookie)
    assert.equal((await call('GET', '/api/accounts', undefined, cookie)).status, 200)
    assert.equal((await call('GET', '/api/auth/me', undefined, cookie)).body.user.mfaSetupRequired, false)
    assert.equal((await call('POST', '/api/auth/mfa/disable', { password: PASSWORD, code: codes[0] }, cookie)).status, 403, 'cannot be turned off')
  })
}

test('turning MFA off and replacing recovery codes need the password and a code', async () => {
  await addUser(admin, 'olive')
  const { cookie } = await login('olive')
  const { codes } = await enrol(cookie)
  assert.equal((await call('POST', '/api/auth/mfa/setup', { password: PASSWORD }, cookie)).status, 400, 'cannot swap the authenticator')
  assert.equal((await call('POST', '/api/auth/mfa/recovery-codes', { password: 'wrong', code: codes[0] }, cookie)).status, 403)
  const fresh = await call('POST', '/api/auth/mfa/recovery-codes', { password: PASSWORD, code: codes[0] }, cookie)
  assert.equal(fresh.status, 200)
  assert.equal((await call('POST', '/api/auth/mfa/disable', { password: PASSWORD, code: codes[1] }, cookie)).status, 403, 'old codes stop working')
  assert.equal((await call('POST', '/api/auth/mfa/disable', { password: PASSWORD, code: fresh.body.recoveryCodes[0] }, cookie)).status, 200)
  assert.equal((await login('olive')).body.user.username, 'olive')
})

test('an older session must confirm the password to start setup', async () => {
  const id = await addUser(admin, 'old')
  const { cookie } = await login('old')
  run('UPDATE sessions SET created_at = ? WHERE user_id = ?', new Date(Date.now() - 3600_000).toISOString(), id)
  assert.equal((await call('GET', '/api/auth/mfa', undefined, cookie)).body.needsPassword, true)
  assert.equal((await call('POST', '/api/auth/mfa/setup', {}, cookie)).status, 403)
  assert.equal((await call('POST', '/api/auth/mfa/setup', { password: PASSWORD }, cookie)).status, 200)
})

test('admins can reset others but not themselves, and nothing secret is listed or logged', async () => {
  const id = await addUser(admin, 'lost')
  const { cookie } = await login('lost')
  const { secret, codes } = await enrol(cookie)
  const list = await call('GET', '/api/users', undefined, admin)
  const row = list.body.find((u: any) => u.id === id)
  assert.deepEqual([row.mfa_enabled, row.mfa_required], [true, false])
  assert.deepEqual(Object.keys(row).sort(), ['created_at', 'id', 'mfa_enabled', 'mfa_required', 'role', 'username'])
  assert.equal((await call('DELETE', `/api/users/${query("SELECT id FROM users WHERE username = 'boss'").id}/mfa`, undefined, admin)).status, 400)
  assert.equal((await call('DELETE', `/api/users/${id}/mfa`, undefined, admin)).status, 200)
  assert.equal((await call('GET', '/api/auth/me', undefined, cookie)).status, 401)
  assert.equal((await login('lost')).body.user.username, 'lost')
  const log = query("SELECT group_concat(coalesce(details, '')) AS d FROM audit_log").d
  for (const s of [secret, ...codes]) assert.ok(!log.includes(s))
  assert.equal((await call('DELETE', `/api/users/${id}`, undefined, admin)).status, 200)
})

test('the reset-mfa command and recovery codes work after SECRET_KEY changes', async () => {
  const id = await addUser(admin, 'stuck')
  const { secret, codes } = await enrol((await login('stuck')).cookie)
  run('UPDATE users SET mfa_secret = ? WHERE id = ?', Buffer.alloc(48).toString('base64'), id) // unreadable, as with a new key
  allowReuse('stuck')
  const { challenge } = (await login('stuck')).body
  assert.equal((await call('POST', '/api/auth/mfa/verify', { challenge, code: codeFor(secret) })).status, 401)
  assert.equal((await call('POST', '/api/auth/mfa/verify', { challenge, code: codes[0] })).status, 200)
  const cli = spawnSync(process.execPath, ['--import', 'tsx', 'src/scripts/resetMfa.ts', 'stuck'], { cwd: root, env, encoding: 'utf8' })
  assert.equal(cli.status, 0, cli.stderr)
  assert.equal((await login('stuck')).body.user.username, 'stuck')
})
