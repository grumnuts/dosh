import { initDb, getDb } from '../db/client'
import { clearMfa } from '../services/mfa'

const [, , username] = process.argv

if (!username) {
  console.error('Usage: npm run reset-mfa -- <username>')
  process.exit(1)
}

initDb(process.env.DB_PATH ?? './data/dosh.db')
const user = getDb().prepare('SELECT id FROM users WHERE username = ?').get(username) as { id: number } | undefined

if (!user) {
  console.error(`Error: User "${username}" not found`)
  process.exit(1)
}

clearMfa(user.id)
getDb().prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id)
console.log(`Two-factor authentication removed for "${username}". All sessions invalidated.`)
