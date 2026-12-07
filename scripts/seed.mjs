import { demoActor, replay, sandbox } from '../lib/sandbox.mjs'

const mode = process.argv[2]
if (!['before', 'completed'].includes(mode)) {
  console.error('Usage: npm run seed -- before|completed')
  process.exit(1)
}
const store = sandbox(undefined, { extractor: 'fixture', deferPayment: false })
try {
  store.seedHistory(true)
  if (mode === 'completed') await replay(store)
  console.log(JSON.stringify(store.budget(demoActor), null, 2))
} finally {
  store.close()
}
