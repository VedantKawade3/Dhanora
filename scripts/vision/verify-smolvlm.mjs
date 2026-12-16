// Execute from the web repository root with the local llama.cpp server running.
import { listen, model, read, ground } from './smolvlm-adapter.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
const sharp = createRequire(resolve('package.json'))('sharp')
const file = 'scripts/fixtures/alternate-order.pdf'
const pdf = readFileSync(file)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const report = {
  source: sha(pdf),
  script: sha(readFileSync('scripts/check-local-vision.mjs')),
  webModule: sha(readFileSync('lib/invoice-agent.mjs')),
  model,
  mode: 'Local llama.cpp with image-only transcription adapter',
  calls: []
}
const server = await listen(0, (result) => {
  report.calls.push(result)
  console.log(JSON.stringify(result))
})
process.env.DHANORA_VISION_MODEL = model
process.env.DHANORA_VISION_BASE_URL = 'http://127.0.0.1:' + server.address().port + '/v1'
try {
  const proof = await new Promise((ok, fail) => {
    const child = spawn(process.execPath, ['scripts/check-local-vision.mjs'], {
      stdio: ['ignore', 'pipe', 'inherit']
    })
    let out = ''
    child.stdout.on('data', (chunk) => (out += chunk))
    child
      .on('error', fail)
      .on('close', (code) =>
        code === 0 ? ok(JSON.parse(out)) : fail(new Error('Original Dhanora check failed. ' + out))
      )
  })
  assert.equal(report.calls.length, 1)
  assert.equal(proof.investigation.model, model)
  assert.equal(proof.status, 'held')
  report.dhanora = { ...proof, stockCheckExitCode: 0, spentPaise: 0 }
  console.log('Original check passed')
  const { sandbox, demoActor } = await import(pathToFileURL(resolve('lib/sandbox.mjs')))
  const dir = mkdtempSync(join(tmpdir(), 'dhanora-synthetic-'))
  const store = sandbox(join(dir, 'test.sqlite'), { extractor: 'agent' })
  try {
    const changed = Buffer.from(pdf.toString('latin1').replace('PO-101', 'PO-736'), 'latin1')
    assert.notDeepEqual(changed, pdf)
    const alt = await store.upload(demoActor, 'new-reference-test', changed, 'application/pdf')
    assert.equal(report.calls.length, 2)
    assert.ok(alt.investigation.evidence.some((item) => item.quote === 'Buyer ref: PO-736'))
    assert.equal(alt.invoice.reasonCode, 'po_mismatch')
    await assert.rejects(
      store.review(demoActor, alt.invoice.id, 'attempted-approval', {
        action: 'approve',
        expectedVersion: alt.invoice.version
      }),
      { code: 'po_mismatch' }
    )
    assert.equal((await store.budget(demoActor)).spentPaise, 0)
    report.changedOrder = {
      source: sha(changed),
      status: alt.invoice.status,
      reason: alt.invoice.reasonCode,
      evidence: alt.investigation.evidence,
      approvalRefused: true,
      spentPaise: 0
    }
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
  const blank = await sharp({ create: { width: 500, height: 400, channels: 3, background: 'white' } })
    .png()
    .toBuffer()
  const sourceLine = 'Buyer ref: PO-101'
  report.blankControl = await read(blank, sourceLine)
  assert.equal(report.blankControl.decision.action, 'ask_owner')
  assert.equal(ground(report.calls[0].rawGeneration, 'Buyer ref: PO-1019').action, 'ask_owner')
  assert.equal(ground(report.calls[1].rawGeneration, sourceLine).action, 'ask_owner')
  report.mismatchedTextRejected = true
  report.partialMatchRejected = true
  report.passed = true
  writeFileSync('vision-proof.json', JSON.stringify(report, null, 2) + '\n')
  console.log('All checks passed. See vision-proof.json.')
} finally {
  server.close()
}
