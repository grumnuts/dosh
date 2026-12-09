import crypto from 'crypto'

export const SECRET_KEY = process.env.SECRET_KEY ?? (() => {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SECRET_KEY environment variable is required in production')
  }
  return 'dev-secret-change-me-in-production'
})()

/** Sessions are stored keyed by this HMAC, so a leaked database or backup holds no usable session IDs. */
export function hashSessionId(sessionId: string): string {
  return crypto.createHmac('sha256', SECRET_KEY).update(sessionId).digest('hex')
}
