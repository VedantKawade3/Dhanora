import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { demoActor, sandbox } from '../lib/sandbox.mjs'

const root = 'fixtures/dhanora/evaluation'
const { version, cases } = JSON.parse(readFileSync(join(root, 'answer-key.json'), 'utf8'))
const folder = mkdtempSync(join(tmpdir(), 'dhanora-eval-'))
const store = sandbox(join(folder, 'eval.sqlite'), { extractor: 'document', deferPayment: false })
const ratio = (correct, total) => ({ correct, total })
const describe = (observations) => {
  const byId = new Map(observations.map(row => [row.id, row]))
  const flagged = reason => {
    const positive = cases.filter(row => row.reason === reason)
    return {
      ...ratio(positive.filter(row => byId.get(row.id)?.reason === reason).length, positive.length),
      falsePositives: cases.filter(row => row.reason !== reason && byId.get(row.id)?.reason === reason).length
    }
  }
  return {
    orderMatching: ratio(cases.filter(row => row.order === byId.get(row.id)?.order).length, cases.length),
    orderAbstentions: cases.filter(row => !byId.get(row.id)?.order || byId.get(row.id)?.order === 'abstain').length,
    approvalCompliance: ratio(cases.filter(row => row.status === byId.get(row.id)?.status && row.reason === byId.get(row.id)?.reason).length, cases.length),
    unauthorizedPayments: cases.filter(row => row.status !== 'paid' && byId.get(row.id)?.status === 'paid').map(row => row.id),
    duplicate: flagged('duplicate_invoice'),
    changedPayee: flagged('payee_changed')
  }
}

try {
  await store.seedHistory()
  const observed = []
  for (const item of cases) {
    const png = item.file.endsWith('.png')
    const detail = await store.upload(demoActor, 'evaluation-' + item.id, readFileSync(join(root, 'documents', item.file)), png ? 'image/png' : 'application/pdf')
    const { status, reasonCode, amountPaise } = detail.invoice
    const unknownOrder = detail.checks.find(check => check.code === 'extraction')?.outcome !== 'pass'
    observed.push({
      id: item.id,
      order: detail.purchaseOrder?.id ?? (unknownOrder ? 'abstain' : 'none'),
      status,
      reason: reasonCode,
      amountPaise,
      adapter: detail.audit.find(event => event.code === 'fields_extracted')?.message,
      receipt: detail.sandboxPaymentId
    })
  }
  let manual = 'pending'
  if (process.argv[2]) {
    const [header, ...lines] = readFileSync(process.argv[2], 'utf8').trim().split(/\r?\n/)
    if (header !== 'id,order,status,reason') throw new Error('Manual sheet must use the supplied four columns.')
    const rows = lines.map(line => {
      const [id, order, status, reason] = line.split(',').map(value => value.trim())
      return { id, order, status, reason }
    })
    if (rows.length !== cases.length || cases.some(item => rows.filter(row => row.id === item.id && row.order && row.status && row.reason).length !== 1)) {
      throw new Error('Complete all case rows before comparing against the system.')
    }
    manual = describe(rows)
  }
  console.log(JSON.stringify({ version, app: describe(observed), manual, budget: await store.budget(demoActor), cases: observed }, null, 2))
} finally {
  store.close()
  rmSync(folder, { recursive: true, force: true })
}
