import { demoActor, replay, sandbox } from '../lib/sandbox.mjs'

const mode = process.argv[2]
if (!['before', 'completed'].includes(mode)) {
  console.error('Usage: npm run seed -- before|completed')
  process.exit(1)
}
if (process.env.DATABASE_URL) {
  console.error('Seeding resets a local SQLite file. Unset DATABASE_URL before running this command.')
  process.exit(1)
}
const store = sandbox(undefined, { extractor: 'fixture', deferPayment: false })
try {
  const demo = await store.forShop(demoActor)
  await store.seedHistory(true)
  if (mode === 'completed') await replay(demo)
  console.log(JSON.stringify(await demo.budget(demoActor), null, 2))
} finally {
  store.close()
}
