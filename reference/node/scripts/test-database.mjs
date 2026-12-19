import { randomUUID } from 'node:crypto'
import { Client } from 'pg'

// Tests never reuse a ledger or take their connection from DATABASE_URL.
export async function temporaryPostgres(context) {
  if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL to a local PostgreSQL administrator connection.')
  const url = new URL(process.env.TEST_DATABASE_URL)
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.searchParams.has('host')) {
    throw new Error('The PostgreSQL test server must be local.')
  }
  const name = 'dhanora_test_' + randomUUID().replaceAll('-', '')
  const admin = new Client(url.href)
  await admin.connect()
  try {
    await admin.query('CREATE DATABASE ' + name)
  } catch (error) {
    await admin.end()
    throw error
  }
  context.after(async () => {
    try { await admin.query('DROP DATABASE ' + name) }
    finally { await admin.end() }
  })
  url.pathname = '/' + name
  return url.href
}
