import Fastify from 'fastify'
import { ZodError } from 'zod'
import cookie from '@fastify/cookie'
import staticFiles from '@fastify/static'
import multipart from '@fastify/multipart'
import compress from '@fastify/compress'
import zlib from 'zlib'
import path from 'path'
import fs from 'fs'
import { initDb } from './db/client'
import { SECRET_KEY } from './utils/session'
import { authRoutes } from './routes/auth'
import { userRoutes } from './routes/users'
import { accountRoutes } from './routes/accounts'
import { budgetRoutes } from './routes/budget'
import { transactionRoutes } from './routes/transactions'
import { importRoutes } from './routes/import'
import { auditRoutes } from './routes/audit'
import { payeeRoutes } from './routes/payees'
import { ruleRoutes } from './routes/rules'
import { settingsRoutes } from './routes/settings'
import { reportRoutes } from './routes/reports'
import { investmentRoutes } from './routes/investments'
import { receiptRoutes } from './routes/receipts'
import { aiRoutes } from './routes/ai'
import { refreshAllPrices } from './services/investments'

const PORT = parseInt(process.env.PORT ?? '3000', 10)
const HOST = process.env.HOST ?? '0.0.0.0'
// Which proxies may set X-Forwarded-For/-Proto. Default: loopback and private networks, so a
// reverse proxy on the same host or Docker network works, but direct public clients can't spoof
// their IP (audit log, login throttle). Accepts true/false, a hop count, or a comma-separated list
// of IPs/CIDRs.
function parseTrustProxy(value: string | undefined): boolean | number | string {
  if (!value) return 'loopback,linklocal,uniquelocal'
  if (value === 'true' || value === 'false') return value === 'true'
  if (/^\d+$/.test(value)) return parseInt(value, 10)
  return value
}

const DB_PATH = process.env.DB_PATH ?? './data/dosh.db'
async function start(): Promise<void> {
  initDb(DB_PATH)

  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? 'info',
    },
    trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  })

  // Security headers; routes may set a stricter CSP of their own (e.g. receipts)
  app.addHook('onSend', async (_request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('X-Frame-Options', 'DENY')
    reply.header('Referrer-Policy', 'same-origin')
    if (!reply.hasHeader('Content-Security-Policy')) {
      reply.header(
        'Content-Security-Policy',
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
      )
    }
  })

  // CSRF: SameSite=Lax still lets sibling subdomains (same-site) submit forms, so reject
  // state-changing requests the browser marks as anything but same-origin. Non-browser clients
  // don't send Sec-Fetch-Site and are unaffected.
  app.addHook('onRequest', async (request, reply) => {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return
    const site = request.headers['sec-fetch-site']
    if (site !== undefined && site !== 'same-origin' && site !== 'none') {
      return reply.code(403).send({ error: 'Cross-site request blocked' })
    }
  })

  // Don't leak internal error text (SQL, stack details) in 5xx responses
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: 'Invalid input', issues: error.issues })
    }
    const statusCode = (error as { statusCode?: number }).statusCode ?? 500
    if (statusCode >= 500) {
      request.log.error(error)
      return reply.code(500).send({ error: 'Internal server error' })
    }
    return reply.send(error)
  })

  // Compress JSON and static assets. Brotli's default quality (11) is too slow to run per request.
  await app.register(compress, {
    brotliOptions: { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } },
  })

  await app.register(cookie, {
    secret: SECRET_KEY,
  })

  await app.register(multipart, {
    limits: {
      fileSize: 10 * 1024 * 1024, // 10MB max CSV
    },
  })

  // Register API routes
  await app.register(authRoutes)
  await app.register(userRoutes)
  await app.register(accountRoutes)
  await app.register(budgetRoutes)
  await app.register(transactionRoutes)
  await app.register(importRoutes)
  await app.register(auditRoutes)
  await app.register(payeeRoutes)
  await app.register(ruleRoutes)
  await app.register(settingsRoutes)
  await app.register(reportRoutes)
  await app.register(investmentRoutes)
  await app.register(receiptRoutes)
  await app.register(aiRoutes)

  // Hourly price refresh for investment holdings
  refreshAllPrices().catch((err) => console.error('[investments] Initial price refresh failed:', err))
  setInterval(() => {
    refreshAllPrices().catch((err) => console.error('[investments] Hourly price refresh failed:', err))
  }, 3_600_000)

  // Serve frontend static files in production
  const frontendDist = path.join(__dirname, '../../frontend/dist')
  if (fs.existsSync(frontendDist)) {
    await app.register(staticFiles, {
      root: frontendDist,
      prefix: '/',
      // Built assets have content hashes in their names, so they never change; index.html must
      // always be revalidated so a new release's asset names are picked up.
      cacheControl: false,
      setHeaders: (res, filePath) => {
        res.setHeader('Cache-Control', filePath.includes(`${path.sep}assets${path.sep}`)
          ? 'public, max-age=31536000, immutable'
          : 'no-cache')
      },
    })

    // SPA fallback — all non-API routes serve index.html
    app.setNotFoundHandler(async (request, reply) => {
      if (request.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'Not found' })
      }
      return reply.sendFile('index.html')
    })
  } else {
    app.log.warn('Frontend dist not found — running API-only mode')
  }

  try {
    await app.listen({ port: PORT, host: HOST })
    app.log.info(`Dosh running at http://${HOST}:${PORT}`)
  } catch (err) {
    app.log.error(err)
    process.exit(1)
  }
}

start()
