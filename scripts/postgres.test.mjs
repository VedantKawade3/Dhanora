import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { postgresDatabase } from '../lib/database.mjs'
import { demoActor as actor, fixture, postgresSandbox, sandbox, replay } from '../lib/sandbox.mjs'
import { importSqlite } from './import-sqlite.mjs'
import { temporaryPostgres } from './test-database.mjs'

function upload(store, key, index = 0) {
  const file = fixture.replayCases[index].files[0]
  return store.upload(actor, key, readFileSync(join('fixtures/dhanora/shared', file.path)), file.mediaType)
}

test('cold starts, concurrent retries, conflicting keys and reservations across pools', async context => {
  const url = await temporaryPostgres(context)
  const options = { extractor: 'fixture', deferPayment: true }
  const stores = await Promise.all([postgresSandbox(url, options), postgresSandbox(url, options)])
  try {
    await Promise.all(stores.map(store => store.seedHistory()))
    const [first, second] = await Promise.all(stores.map(store => upload(store, 'same-retry')))
    assert.deepEqual(first, second)
    assert.equal(first.invoice.status, 'processing')
    await assert.rejects(upload(stores[1], 'same-retry', 1), { code: 'idempotency_conflict' })
    const [left, right] = await Promise.all(stores.map(store => store.detail(actor, first.invoice.id)))
    assert.deepEqual(left, right)
    assert.equal(left.audit.filter(e => e.code === 'payment_confirmed').length, 1)
    assert.equal((await stores[1].list(actor)).items.length, 1)
    assert.deepEqual(await stores[0].budget(actor), fixture.replayCases[0].expectedBudgetAfter)
    const [one, two] = await Promise.all(stores.map((store, i) => upload(store, 'separate-' + i, 1)))
    assert.deepEqual([one.invoice.reasonCode, two.invoice.reasonCode].sort(), ['duplicate_invoice', 'payment_unconfirmed'])
  } finally {
    await Promise.all(stores.map(store => store.close()))
  }
})

test('SQLite import preserves audit, documents, claims and retry results and refuses a populated target', async context => {
  const url = await temporaryPostgres(context)
  const dir = mkdtempSync(join(tmpdir(), 'dhanora-import-'))
  const file = join(dir, 'source.sqlite')
  const source = sandbox(file, { extractor: 'fixture', deferPayment: false })
  const db = await postgresDatabase(url)
  try {
    await source.seedHistory()
    await replay(source)
    const second = await source.createShop(actor, 'import-shop', { name: 'Second shop', weeklyLimitPaise: 10_000 })
    assert.deepEqual(await importSqlite(db, file), { shops: 1, invoices: 7, payments: 3, operations: 7 })
    await assert.rejects(importSqlite(db, file), /Destination contains ledger data/)
    const store = await postgresSandbox(url)
    try {
      await store.seedHistory()
      assert.deepEqual(await store.shops(actor), await source.shops(actor))
      const other = { ...actor, merchant: second.id }
      assert.equal((await (await store.forShop(other)).budget(other)).remainingPaise, 10_000)
      assert.deepEqual(await store.budget(actor), await source.budget(actor))
      assert.deepEqual(await store.list(actor), await source.list(actor))
      for (const [i, item] of fixture.replayCases.entries()) {
        const id = item.resultInvoiceId
        assert.deepEqual(await store.detail(actor, id), await source.detail(actor, id))
        assert.deepEqual(await store.document(actor, id), await source.document(actor, id))
        assert.deepEqual(await upload(store, 'seed-' + item.id, i), await source.detail(actor, id))
      }
      assert.equal((await upload(store, 'another-request')).invoice.reasonCode, 'duplicate_invoice')
    } finally {
      await store.close()
    }
  } finally {
    source.close()
    await db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a failed import rolls back even after invoices have been written', async context => {
  const url = await temporaryPostgres(context)
  const db = await postgresDatabase(url)
  const dir = mkdtempSync(join(tmpdir(), 'dhanora-rollback-'))
  const file = join(dir, 'source.sqlite')
  const source = sandbox(file)
  try {
    await source.seedHistory()
    await db.transaction('test', tx => tx.run(
      "INSERT INTO dhanora.payments VALUES ('test', 'claim', 'receipt', 'week', 1, 'intent', 'paid')"))
    await assert.rejects(importSqlite(db, file), /Destination contains ledger data/)
    assert.equal(await db.get('SELECT 1 FROM dhanora.invoices LIMIT 1'), undefined)
    assert.equal((await db.get('SELECT merchant FROM dhanora.payments')).merchant, 'test')
  } finally {
    source.close()
    await db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Vercel refuses a missing connection and retries initialization after configuration', async context => {
  const url = await temporaryPostgres(context)
  const { service } = await import('../lib/http.mjs')
  const previous = { VERCEL: process.env.VERCEL, DATABASE_URL: process.env.DATABASE_URL }
  try {
    process.env.VERCEL = '1'
    delete process.env.DATABASE_URL
    await assert.rejects(service(), { status: 503, code: 'database_unconfigured' })
    process.env.DATABASE_URL = url
    const [a, b] = await Promise.all([service(), service()])
    try {
      assert.equal(a, b)
      assert.deepEqual(await a.budget(actor), fixture.initialBudget)
    } finally {
      await a.close()
    }
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
