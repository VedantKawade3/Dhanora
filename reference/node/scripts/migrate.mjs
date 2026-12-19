import { postgresDatabase } from '../lib/database.mjs'
import { importSqlite } from './import-sqlite.mjs'

const args = process.argv.slice(2)
if (!process.env.DATABASE_URL) {
  console.error('Set DATABASE_URL to the target PostgreSQL connection string.')
  process.exit(1)
}
if (args.length && (args.length !== 2 || args[0] !== '--from-sqlite' || !args[1])) {
  console.error('Usage: npm run db:migrate [-- --from-sqlite path/to/sandbox.sqlite]')
  process.exit(1)
}
let db
try {
  db = await postgresDatabase(process.env.DATABASE_URL)
  if (args.length) {
    const counts = await importSqlite(db, args[1])
    console.log('Imported rows', counts)
  }
  console.log('PostgreSQL schema ready.')
} catch (error) {
  // A driver error can contain connection details or invoice values.
  const safe = ['Incomplete Dhanora schema.', 'Destination contains ledger data.', 'Expected a version 1', 'Incomplete import']
  console.error(safe.some(prefix => error.message.startsWith(prefix))
    ? error.message
    : 'Migration failed. Check the source file, URL, TLS and database permissions. ' + (error.code ?? ''))
  process.exitCode = 1
} finally {
  await db?.close()
}
