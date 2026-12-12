import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { startSandbox } from './test-server.mjs'
import { fixture } from '../lib/sandbox.mjs'

test('web session and Android bearer observe and review the same six uploads', { timeout: 20_000 }, async context => {
  const { origin, token, send } = await startSandbox(context)
  assert.equal((await send('/api/v1/budget')).status, 401)
  const login = await send('/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
  assert.equal(login.status, 200)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const csrf = (await login.json()).csrf
  const bearer = { Authorization: 'Bearer ' + token }
  const web = { Cookie: cookie }
  const webWrite = { ...web, 'X-CSRF-Token': csrf, Origin: origin }
  const invoices = []
  for (const [i, item] of fixture.replayCases.entries()) {
    const source = item.files[0]
    const bytes = readFileSync(join('fixtures/dhanora/shared', source.path))
    const form = new FormData()
    form.set('file', new Blob([bytes], { type: source.mediaType }), 'upload.pdf')
    const key = randomUUID()
    if (i === 0) assert.equal((await send('/api/v1/invoices', { method: 'POST', body: form, headers: { ...web, 'Idempotency-Key': key } })).status, 403)
    const result = await send('/api/v1/invoices', { method: 'POST', body: form, headers: { ...(i % 2 ? webWrite : bearer), 'Idempotency-Key': key } })
    assert.equal(result.status, 202)
    const value = await result.json()
    const path = '/api/v1/invoices/' + value.invoice.id
    assert.equal(value.invoice.status, item.expectedStatus)
    assert.equal(value.invoice.reasonCode, item.expectedReasonCode)
    assert.deepEqual(await (await send(path, { headers: web })).json(), value)
    assert.deepEqual(Buffer.from(await (await send(path + '/document', { headers: bearer })).arrayBuffer()), bytes)
    const repeated = await send('/api/v1/invoices', { method: 'POST', body: form, headers: { ...(i % 2 ? webWrite : bearer), 'Idempotency-Key': key } })
    assert.deepEqual(await repeated.json(), value)
    invoices.push(value)
  }
  for (const headers of [bearer, web]) {
    assert.deepEqual(await (await send('/api/v1/budget', { headers })).json(), fixture.completedSnapshot.budget)
  }
  const bill = invoices[3].invoice
  const reviewUrl = '/api/v1/invoices/' + bill.id + '/review'
  const review = action => send(reviewUrl, {
    method: 'POST', headers: { ...bearer, 'Idempotency-Key': randomUUID(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, expectedVersion: bill.version })
  })
  assert.equal((await review('approve')).status, 422)
  assert.equal((await review('reject')).status, 200)
  assert.equal((await review('reject')).status, 409)
  const webDetail = await (await send('/api/v1/invoices/' + bill.id, { headers: web })).json()
  assert.equal(webDetail.invoice.status, 'rejected')
  assert.ok(webDetail.audit.some(event => event.code === 'owner_reject'))
  assert.equal((await (await send('/api/v1/budget', { headers: web })).json()).remainingPaise, 1_750_000)
})
