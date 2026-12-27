import { createServer } from 'node:http'
import assert from 'node:assert/strict'

export const fixtureModel = 'Dhanora-Protocol-Fixture'

// Both clients must send an image through the real reader. Never accept a
// text-only request, a deployment credential or the name of a live model.
export async function startProtocolFixture() {
  let images = 0
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.method === 'GET' && req.url === '/v1/models') {
      return res.end(JSON.stringify({ data: [{ id: fixtureModel }] }))
    }
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return res.writeHead(404).end()
    try {
      assert.equal(req.headers.authorization, undefined)
      let raw = ''
      for await (const chunk of req) {
        raw += chunk
        assert.ok(raw.length < 2_000_000)
      }
      const { model, messages } = JSON.parse(raw)
      assert.equal(model, fixtureModel)
      const parts = messages[0].content
      const url = parts.find(p => p.type === 'image_url').image_url.url
      assert.match(url, /^data:image\/png;base64,iVBORw0KGgo/)
      assert.ok(parts.some(p => p.type === 'text' && /purchase order reference/i.test(p.text)))
      images++
      res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'PO-101' } }] }))
    } catch {
      res.writeHead(400).end()
    }
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/v1',
    assertUsed: () => assert.ok(images > 0, 'No invoice image reached the protocol fixture'),
    close: () => new Promise(resolve => server.close(resolve))
  }
}
