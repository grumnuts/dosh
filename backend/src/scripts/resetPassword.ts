import argon2 from 'argon2'
import readline from 'readline'
import { initDb, getDb } from '../db/client'

const [, , username, passwordArg] = process.argv

if (!username) {
  console.error('Usage: npm run reset-password -- <username>')
  process.exit(1)
}

// Prompt rather than take the password on the command line, where it lands in shell history and `ps`
function promptHidden(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  const mutable = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream }
  let muted = false
  mutable._writeToOutput = (s: string) => { if (!muted) mutable.output.write(s) }
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close()
      process.stdout.write('\n')
      resolve(answer)
    })
    muted = true
  })
}

async function main(): Promise<void> {
  const newPassword = passwordArg ?? await promptHidden('New password: ')

  if (newPassword.length < 8) {
    console.error('Error: Password must be at least 8 characters')
    process.exit(1)
  }

  const dbPath = process.env.DB_PATH ?? './data/dosh.db'
  initDb(dbPath)
  const db = getDb()

  const user = db.prepare('SELECT id FROM users WHERE username = ?').get(username) as { id: number } | undefined

  if (!user) {
    console.error(`Error: User "${username}" not found`)
    process.exit(1)
  }

  const hash = await argon2.hash(newPassword)
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, user.id)
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id)
  console.log(`Password reset for "${username}". All sessions invalidated.`)
}

main()
