import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const sessionPath = fs.mkdtempSync(path.join(os.tmpdir(), 'haruna-session-'))
process.env.SESSION_PATH = sessionPath
process.env.PAIRING_NUMBER = '6280000000000'
const creds = path.join(sessionPath, 'creds.json')

const { onConnectionUpdate, cleanupConnectionWatcher } = await import('#events/connection-watcher.js')
const guard = await import('#network/pairing-guard.js')

async function close(t, statusCode) {
  fs.mkdirSync(sessionPath, { recursive: true })
  fs.writeFileSync(creds, '{}')
  const exit = t.mock.method(process, 'exit', () => { throw new Error('exit') }) // stop here, like the real exit
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const restart = t.mock.fn()
  const error = Object.assign(new Error('closed'), { output: { statusCode } })
  await onConnectionUpdate({ connection: 'close', lastDisconnect: { error } }, restart).catch((err) => {
    if (err.message !== 'exit') throw err
  })
  t.mock.timers.tick(60_000)
  cleanupConnectionWatcher()
  return { exits: exit.mock.callCount(), restarts: restart.mock.callCount() }
}

test('badSession (500) reconnects and keeps the session', async (t) => {
  assert.deepEqual(await close(t, 500), { exits: 0, restarts: 1 })
  assert.ok(fs.existsSync(creds))
})

test('forbidden (403) still clears the session and exits', async (t) => {
  const { exits } = await close(t, 403)
  assert.equal(exits, 1)
  assert.ok(!fs.existsSync(creds))
})

test('pairing expired (401 before first connect) clears stale creds and retries', async (t) => {
  guard.resetPairingGuard()
  guard.notePairingCode()
  assert.deepEqual(await close(t, 401), { exits: 0, restarts: 1 })
  assert.ok(fs.existsSync(sessionPath), 'keeps the folder (bind mount)')
  assert.ok(!fs.existsSync(creds))
})

for (const code of [408, 401]) {
  test(`stops reconnecting once every pairing code is used up (${code})`, async (t) => {
    guard.resetPairingGuard()
    for (let i = 0; i < guard.pairingMaxCodes(); i++) guard.notePairingCode()
    assert.deepEqual(await close(t, code), { exits: 0, restarts: 0 })
    assert.ok(!fs.existsSync(creds))
    guard.resetPairingGuard()
  })
}
