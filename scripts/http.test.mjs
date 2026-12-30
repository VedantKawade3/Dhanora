import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { startSandbox } from './test-server.mjs'
const fixture = JSON.parse(readFileSync('fixtures/dhanora/shared/demo.json'))

test('web session and Android bearer observe and review the same six uploads', { timeout: 90_000 }, async context => {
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
  const ask = (headers,message) => send('/api/v1/assistant',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({message})})
  assert.equal((await ask({},'budget')).status,401)
  assert.equal((await ask(web,'budget')).status,403)
  assert.equal((await ask(webWrite,'x'.repeat(9000))).status,413)
  assert.equal((await ask(bearer,' ')).status,400)
  const shared = await (await ask(webWrite,'budget')).json()
  assert.match(shared.answer,/17,500/)
  assert.deepEqual(await (await ask(bearer,'budget')).json(),shared)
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

test('packaged OCR catches the changed payee with native document tools unavailable', { timeout: 90_000 }, async context => {
  const oldPath=process.env.PATH, runtime=process.env.DHANORA_DOCUMENT_RUNTIME
  let server
  try {
    process.env.PATH = ''
    process.env.DHANORA_DOCUMENT_RUNTIME = 'portable'
    server = await startSandbox(context)
  } finally {
    process.env.PATH = oldPath
    if(runtime==null)delete process.env.DHANORA_DOCUMENT_RUNTIME
    else process.env.DHANORA_DOCUMENT_RUNTIME=runtime
  }
  const form=new FormData()
  form.set('file',new Blob([readFileSync('scripts/fixtures/shinde-tilted.jpg')],{type:'image/jpeg'}),'tilted.jpg')
  const result=await server.send('/api/v1/invoices',{method:'POST',body:form,headers:{
    Authorization:'Bearer '+server.token,'Idempotency-Key':randomUUID()
  }})
  assert.equal(result.status,202)
  const bill=await result.json()
  assert.equal(bill.investigation.routing.action,'read_again')
  assert.equal(bill.invoice.reasonCode,'payee_changed')
  assert.equal(bill.sandboxPaymentId,null)
})

test('shop credentials isolate ledgers while the admin controls both cookie and Android requests', { timeout: 90_000 }, async context => {
  const { send, token, adminToken, origin } = await startSandbox(context)
  const bearer = secret => ({ Authorization: 'Bearer ' + secret })
  const owner = bearer(token)
  const admin = bearer(adminToken)
  const scope = (identity, id) => ({ ...identity, 'X-Dhanora-Shop': id })
  async function call(route, headers, status = 200, input, key = randomUUID()) {
    const init = input ? { method: 'POST', body: JSON.stringify(input),
      headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': key } } : { headers }
    const result = await send('/api/v1/' + route, init)
    const value = await result.json()
    assert.equal(result.status, status, route + ' ' + (value.message ?? result.status))
    return value
  }
  const upload = async (headers, expected = 202) => {
    const form = new FormData()
    form.set('file', new Blob([readFileSync(join('fixtures/dhanora/shared', fixture.replayCases[0].files[0].path))],
      { type: 'application/pdf' }), 'order.pdf')
    const result = await send('/api/v1/invoices', { method: 'POST', body: form,
      headers: { ...headers, 'Idempotency-Key': 'same-upload-key' } })
    const value = await result.json()
    assert.equal(result.status, expected, value.message)
    return value.invoice
  }
  await call('admin', {}, 401)
  await call('admin', owner, 403)
  const oldId = fixture.merchant.id
  const input = { name: 'Sagar Stores', weeklyLimitPaise: 2_000_000, supplierIds: ['supplier-01'] }
  await call('shops', owner, 400, { ...input, supplierIds: ['unknown'] })
  const { id } = await call('shops', owner, 201, input, 'create-sagar')
  assert.equal((await call('shops', owner, 201, input, 'create-sagar')).id, id)
  await call('shops', owner, 409, { ...input, name: '  sagar   STORES ' })
  await call('shops', owner, 409, { ...input, name: 'New' }, 'create-sagar')
  await call('invoices', scope(owner, 'merchant-unknown'), 403)
  assert.equal((await call('shops', owner)).items.length, 2)
  const fromShop = scope(owner, id)
  assert.equal((await call('suppliers', fromShop)).items.length, 1)
  const bill = await upload(owner)
  assert.equal(bill.status, 'paid')
  const path = 'invoices/' + bill.id
  await call(path, fromShop, 404)
  await call(path + '/document', fromShop, 404)
  await call(path + '/review', fromShop, 404, { action: 'reject', expectedVersion: bill.version })
  assert.equal((await call('budget', fromShop)).remainingPaise, input.weeklyLimitPaise)
  const login = await send('/api/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: adminToken, adminOnly: true }) })
  const cookie = { Cookie: login.headers.get('set-cookie').split(';')[0], Origin: origin }
  const web = scope({ ...cookie, 'X-CSRF-Token': (await login.json()).csrf }, id)
  const rotate = { id, action: 'rotate', revision: 1 }
  await call('admin', scope(cookie, id), 403, rotate)
  await call('admin', fromShop, 403, rotate)
  await call('admin', admin, 400, rotate)
  const issued = await call('admin', web, 200, rotate, 'first-issue')
  assert.ok(issued.secret.startsWith('shop_'))
  assert.equal((await call('admin', web, 200, rotate, 'first-issue')).secret, undefined)
  const staff = bearer(issued.secret)
  const restricted = await call('shops', staff)
  assert.equal(restricted.items.length, 1)
  assert.equal(restricted.canCreate, false)
  assert.equal((await call('budget', staff)).merchantId, id)
  await call('shops', staff, 403, input)
  await call('admin', staff, 403)
  await call('admin', staff, 403, rotate)
  await call('budget', scope(staff, oldId), 403)
  await call(path + '/document?shop=' + oldId, staff, 403)
  const save = { ...input, id, action: 'save', paused: true, revision: 2, notice: 'Inventory check', approvalAbovePaise: 0 }
  await call('admin', web, 200, save)
  await call('admin', web, 409, save)
  await upload(staff, 423)
  assert.equal((await call('shops', staff)).items[0].notice, save.notice)
  await call('admin', web, 200, { ...save, revision: 3, paused: false })
  const held = await upload(staff)
  assert.equal(held.reasonCode, 'owner_approval_required')
  const review = 'invoices/' + held.id + '/review'
  const approval = { action: 'approve', expectedVersion: held.version }
  await call('admin', web, 200, { ...save, revision: 4 })
  await call(review, staff, 423, approval)
  await call('admin', web, 200, { ...save, revision: 5, paused: false, supplierIds: ['supplier-02'] })
  await call(review, staff, 422, approval)
  await call('admin', web, 200, { ...save, revision: 6, paused: false })
  assert.equal((await call(review, web, 200, approval)).invoice.status, 'paid')
  const tooLow = await call('admin', web, 409, { ...save, revision: 7, weeklyLimitPaise: 100 })
  assert.equal(tooLow.code, 'below_committed')
  assert.equal((await call('budget', staff)).remainingPaise, 150_000)
  assert.equal((await call('budget', owner)).remainingPaise, 3_150_000)
  const replacement = await call('admin', web, 200, { ...rotate, revision: 7 })
  await call('budget', staff, 401)
  await call('budget', bearer(replacement.secret))
  await call('admin', web, 200, { id, action: 'revoke', revision: 8 })
  await call('budget', bearer(replacement.secret), 401)
  const snapshot = await call('admin', admin)
  assert.equal(snapshot.bills.length, 2)
  assert.equal(snapshot.shops.find(s => s.id === id).paid, 1_850_000)
  assert.equal(snapshot.shops.find(s => s.id === id).linked, false)
  assert.equal(snapshot.events.length, 9)
  assert.ok(!JSON.stringify(snapshot).includes(issued.secret))
})
