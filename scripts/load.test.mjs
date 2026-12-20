import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { startSandbox } from './test-server.mjs'

const pdf = name => new Blob(
  [readFileSync('fixtures/dhanora/shared/samples/' + name + '.pdf')],
  { type: 'application/pdf' }
)
const grocery = pdf('01-grocery')
const dairy = pdf('02-dairy')
const large = pdf('06-budget')
const batch = (n, fn) => Array.from({ length: n }, (_, i) => fn(i))

function summary(times) {
  const sorted = times.toSorted((a, b) => a - b)
  const percentile = p => Math.round(sorted[Math.ceil(p * sorted.length) - 1])
  return { requests: times.length, medianMs: percentile(0.5), p95Ms: percentile(0.95) }
}

test('concurrent invoice retries and competing orders preserve the weekly budget', { timeout: 60_000 }, async t => {
  // This test always uses the disposable loopback SQLite server, even in a configured shell.
  for (const key of ['TEST_DATABASE_URL', 'DHANORA_VISION_MODEL', 'DHANORA_CHAT_MODEL', 'DHANORA_EXTERNAL_INFERENCE']) {
    const previous = process.env[key]
    t.after(() => {
      if (previous === undefined) delete process.env[key]
      else process.env[key] = previous
    })
    delete process.env[key]
  }
  const { send, token } = await startSandbox(t)
  const auth = { Authorization: 'Bearer ' + token }
  const uploads = [], reads = []
  async function request(path, options, status, timings) {
    const start = performance.now()
    const response = await send('/api/v1/' + path, {
      redirect: 'error', signal: AbortSignal.timeout(15_000), ...options
    })
    const value = await response.json()
    timings?.push(performance.now() - start)
    assert.equal(response.status, status, path + ' ' + (value.code || response.status))
    return value
  }
  function submit(file, key = randomUUID()) {
    const body = new FormData()
    body.set('file', file, 'invoice.pdf')
    return request('invoices', {
      method: 'POST', headers: { ...auth, 'Idempotency-Key': key }, body
    }, 202, uploads)
  }
  async function balance(expected, timings) {
    const b = await request('budget', { headers: auth }, 200, timings)
    assert.equal(b.limitPaise, 5_000_000)
    assert.equal(b.reservedPaise, 0)
    assert.ok(expected.includes(b.spentPaise), 'Unexpected committed amount ' + b.spentPaise)
    assert.equal(b.remainingPaise, b.limitPaise - b.spentPaise)
    assert.ok(b.remainingPaise >= 0)
  }

  await balance([0])
  const key = randomUUID()
  const retries = await Promise.all(batch(8, () => submit(grocery, key)))
  for (const result of retries) assert.deepEqual(result, retries[0])
  assert.equal(retries[0].invoice.status, 'paid')
  assert.ok(retries[0].sandboxPaymentId)
  await balance([1_850_000])

  const duplicates = await Promise.all(batch(8, () => submit(grocery)))
  for (const d of duplicates) {
    assert.equal(d.invoice.status, 'blocked')
    assert.equal(d.invoice.reasonCode, 'duplicate_invoice')
    assert.equal(d.duplicateOfId, retries[0].invoice.id)
    assert.equal(d.sandboxPaymentId, null)
  }
  await balance([1_850_000])

  // Either order fits in the remaining ₹31,500, but paying both exceeds the limit.
  const [a, b] = await Promise.all([
    submit(dairy), submit(large),
    ...batch(6, () => balance([1_850_000, 3_250_000, 3_850_000], reads))
  ])
  const [winner, loser] = a.invoice.status === 'paid' ? [a, b] : [b, a]
  assert.equal(winner.invoice.status, 'paid')
  assert.ok(winner.sandboxPaymentId)
  assert.notEqual(winner.sandboxPaymentId, retries[0].sandboxPaymentId)
  assert.equal(loser.invoice.status, 'blocked')
  assert.equal(loser.invoice.reasonCode, 'budget_exceeded')
  assert.equal(loser.sandboxPaymentId, null)
  const spent = winner === a ? 3_250_000 : 3_850_000
  for (let i = 0; i < 8; i++) await Promise.all(batch(8, () => balance([spent], reads)))

  const { items } = await request('invoices', { headers: auth }, 200)
  assert.equal(items.length, 11)
  assert.equal(new Set(items.map(bill => bill.id)).size, 11)
  const paid = items.filter(bill => bill.status === 'paid')
  assert.equal(paid.length, 2)
  assert.equal(paid.reduce((sum, bill) => sum + bill.amountPaise, 0), spent)
  t.diagnostic(JSON.stringify({ uploads: summary(uploads), budgetReads: summary(reads), spentPaise: spent }))
})
