import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveWaVersion } from '#network/wa-version.js'

const web = async () => ({ version: [2, 3000, 2], isLatest: true })
const stale = async () => ({ version: [2, 3000, 1], isLatest: false })
const broken = async () => { throw new Error('offline') }

test('prefers a version marked latest', async () => {
  assert.deepEqual((await resolveWaVersion({ override: '', fetchers: [stale, web] })).version, [2, 3000, 2])
})

test('falls back to a bundled version when nothing is latest', async () => {
  assert.deepEqual((await resolveWaVersion({ override: '', fetchers: [broken, stale] })).version, [2, 3000, 1])
})

test('WA_VERSION override wins', async () => {
  const r = await resolveWaVersion({ override: '2.3000.99', fetchers: [web] })
  assert.deepEqual(r, { version: [2, 3000, 99], source: 'env' })
})

test('ignores a malformed override', async () => {
  assert.deepEqual((await resolveWaVersion({ override: 'abc', fetchers: [web] })).version, [2, 3000, 2])
})

test('throws when every fetcher fails', async () => {
  await assert.rejects(resolveWaVersion({ override: '', fetchers: [broken] }))
})
