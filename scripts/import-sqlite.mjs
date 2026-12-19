import { DatabaseSync } from 'node:sqlite'

const tables = {
  shops: 'merchant, name_key, profile, access_hash, revision',
  invoices: 'merchant, id, received, week, obligation, detail, fields, mime, source',
  payments: 'merchant, obligation, invoice, week, amount, intent, state',
  operations: 'merchant, actor, operation, key, fingerprint, result'
}

export async function importSqlite(db, filename) {
  const source = new DatabaseSync(filename, { readOnly: true })
  try {
    source.exec('BEGIN')
    if (source.prepare('PRAGMA user_version').get().user_version !== 1) {
      throw new Error('Expected a version 1 Dhanora SQLite database.')
    }
    return await db.transaction('import', async tx => {
      await tx.run('LOCK TABLE dhanora.shops, dhanora.invoices, dhanora.payments, dhanora.operations IN EXCLUSIVE MODE')
      const counts = {}
      for (const [table, columns] of Object.entries(tables)) {
        if (await tx.get('SELECT 1 FROM dhanora.' + table + ' LIMIT 1')) {
          throw new Error('Destination contains ledger data. Import requires an empty database.')
        }
        // Older SQLite ledgers predate the additive shop directory.
        if (table === 'shops' && !source.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='shops'").get()) continue
        const names = columns.split(', ')
        const insert = `INSERT INTO dhanora.${table} (${columns}) VALUES (${names.map(() => '?').join(', ')})`
        counts[table] = 0
        for (const row of source.prepare(`SELECT ${columns} FROM ${table}`).iterate()) {
          await tx.run(insert, ...names.map(name => row[name]))
          counts[table]++
        }
        const { total } = await tx.get('SELECT COUNT(*) AS total FROM dhanora.' + table)
        if (Number(total) !== counts[table]) throw new Error('Incomplete import of ' + table)
      }
      return counts
    })
  } finally {
    source.close()
  }
}
