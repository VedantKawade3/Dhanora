import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Pool } from 'pg'

// Keep the same constraints and column order as the original SQLite ledger.
// Use a private schema outside Supabase's default public Data API.
const shopsSchema = `
  CREATE TABLE IF NOT EXISTS dhanora.shops (
    merchant TEXT PRIMARY KEY, name_key TEXT NOT NULL UNIQUE,
    profile TEXT NOT NULL, access_hash TEXT UNIQUE, revision INTEGER NOT NULL
  );
`
const schema = `
  ${shopsSchema}
  CREATE TABLE IF NOT EXISTS dhanora.invoices (
    merchant TEXT NOT NULL, id TEXT NOT NULL, received TEXT NOT NULL,
    week TEXT NOT NULL, obligation TEXT, detail TEXT NOT NULL, fields TEXT,
    mime TEXT, source BYTEA, PRIMARY KEY (merchant, id)
  );
  CREATE INDEX IF NOT EXISTS invoice_week ON dhanora.invoices (merchant, week, received, id);
  CREATE TABLE IF NOT EXISTS dhanora.payments (
    merchant TEXT NOT NULL, obligation TEXT NOT NULL, invoice TEXT NOT NULL,
    week TEXT NOT NULL, amount BIGINT NOT NULL CHECK (amount > 0),
    intent TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('reserved','paid')),
    PRIMARY KEY (merchant, obligation), UNIQUE (merchant, invoice)
  );
  CREATE TABLE IF NOT EXISTS dhanora.operations (
    merchant TEXT NOT NULL, actor TEXT NOT NULL, operation TEXT NOT NULL,
    key TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL,
    PRIMARY KEY (merchant, actor, operation, key)
  );
`

// Async service methods can yield between statements. Queue local reads and
// writes per file so no other request can enter an open SQLite transaction.
const queues = new Map()
function enqueue(file, callback) {
  const previous = queues.get(file) ?? Promise.resolve()
  const result = previous.then(callback)
  const release = () => { if (queues.get(file) === tail) queues.delete(file) }
  const tail = result.then(release, release)
  queues.set(file, tail)
  return result
}

export function sqliteDatabase(filename) {
  const file = resolve(filename)
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(file)
  const local = sql => sql.replaceAll('dhanora.', '')
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    ${local(schema).replace('BYTEA', 'BLOB').replaceAll('BIGINT', 'INTEGER')}
    PRAGMA user_version = 1;
  `)
  const tx = {
    get: (sql, ...values) => db.prepare(local(sql)).get(...values),
    all: (sql, ...values) => db.prepare(local(sql)).all(...values),
    run: (sql, ...values) => db.prepare(local(sql)).run(...values)
  }
  const transaction = (callback, begin) => enqueue(file, async () => {
    db.exec(begin)
    try {
      const result = await callback(tx)
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  })
  return {
    local: true,
    close: () => db.close(),
    get: (...args) => enqueue(file, () => tx.get(...args)),
    all: (...args) => enqueue(file, () => tx.all(...args)),
    snapshot: callback => transaction(callback, 'BEGIN'),
    transaction: (_merchant, callback) => transaction(callback, 'BEGIN IMMEDIATE')
  }
}

function queries(client) {
  // Only fixed SQL templates use '?' placeholders. Bind all values separately.
  const run = (sql, ...values) => {
    let index = 0
    return client.query(sql.replaceAll('?', () => '$' + ++index), values)
  }
  return {
    get: async (...args) => (await run(...args)).rows[0],
    all: async (...args) => (await run(...args)).rows,
    run
  }
}

export async function postgresDatabase(connectionString) {
  const url = new URL(connectionString)
  if (!['postgresql:', 'postgres:'].includes(url.protocol)) throw new Error('Expected a PostgreSQL URL.')
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    url.searchParams.set('sslmode', 'verify-full')
  }
  const pool = new Pool({
    connectionString: url.href, max: 3, idleTimeoutMillis: 10000, connectionTimeoutMillis: 10000
  })
  pool.on('error', () => console.error('An idle PostgreSQL connection was lost.'))
  async function transaction(merchant, callback, readOnly = false) {
    const client = await pool.connect()
    let discard = false
    try {
      if (readOnly) {
        // Keep cross-shop metrics, bills and audit history on the same snapshot.
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
      } else {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
        // Serialize this shop across server instances, before reading payment
        // claims, idempotency keys or remaining budget. Released at commit/rollback.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['dhanora:' + merchant])
      }
      const result = await callback(queries(client))
      await client.query('COMMIT')
      return result
    } catch (error) {
      try { await client.query('ROLLBACK') } catch { discard = true }
      throw error
    } finally {
      client.release(discard)
    }
  }
  const db = queries(pool)
  try {
    const { present, shops } = await db.get(`SELECT num_nonnulls(
      to_regclass('dhanora.invoices'), to_regclass('dhanora.payments'), to_regclass('dhanora.operations')
    ) AS present, to_regclass('dhanora.shops') IS NOT NULL AS shops`)
    if (present !== 0 && present !== 3) throw new Error('Incomplete Dhanora schema. Restore it before starting.')
    if (present === 0) {
      await transaction('schema', async tx => {
        await tx.run('CREATE SCHEMA IF NOT EXISTS dhanora')
        await tx.run('REVOKE ALL ON SCHEMA dhanora FROM PUBLIC')
        await tx.run(schema)
      })
    }
    if (present === 3 && !shops) {
      await transaction('schema', tx => tx.run(shopsSchema))
    }
    return {
      get: db.get, all: db.all, transaction,
      snapshot: callback => transaction(null, callback, true),
      close: () => pool.end()
    }
  } catch (error) {
    await pool.end()
    throw error
  }
}
