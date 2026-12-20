import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

test('seven labelled documents produce the expected amounts, order decisions and sandbox receipts', () => {
  const { cases } = JSON.parse(readFileSync('fixtures/dhanora/evaluation/answer-key.json', 'utf8'))
  const run = JSON.parse(execFileSync(process.env.PYTHON || 'python', ['-m','backend.simulation'], {
    env: { ...process.env, DHANORA_VISION_MODEL: '', DHANORA_EXTERNAL_INFERENCE: '0' }, encoding: 'utf8'
  }))
  assert.deepEqual(run.cases.map(item => item.id), cases.map(item => item.id))
  for (const [index, expected] of cases.entries()) {
    const observed = run.cases[index]
    for (const field of ['order', 'amountPaise', 'status', 'reason']) {
      assert.equal(observed[field], expected[field], expected.id + ' ' + field)
    }
    assert.equal(observed.adapter, 'Extraction adapter: ' + (expected.file.endsWith('.png') ? 'ocr' : 'pdf_text'))
    if (expected.status === 'paid') assert.match(observed.receipt, /^sandbox-/)
    else assert.equal(observed.receipt, null)
  }
  const receipts = run.cases.filter(row => row.receipt).map(row => row.receipt)
  assert.equal(new Set(receipts).size, 2)
  assert.equal(run.budget.remainingPaise, 1_750_000)
  assert.equal(run.budget.reservedPaise, 0)
})
