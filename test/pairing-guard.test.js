import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canRequestPairingCode, notePairingCode, pairingGivenUp, pairingMaxCodes, resetPairingGuard } from '#network/pairing-guard.js'

test('allows PAIRING_MAX_CODES codes, then gives up', () => {
  resetPairingGuard()
  delete process.env.PAIRING_MAX_CODES
  assert.equal(pairingMaxCodes(), 3)
  for (let i = 0; i < 3; i++) {
    assert.ok(canRequestPairingCode())
    notePairingCode()
  }
  assert.ok(!canRequestPairingCode())
  assert.ok(pairingGivenUp())
})

test('PAIRING_MAX_CODES overrides the default, invalid values fall back', () => {
  process.env.PAIRING_MAX_CODES = '1'
  assert.equal(pairingMaxCodes(), 1)
  process.env.PAIRING_MAX_CODES = 'x'
  assert.equal(pairingMaxCodes(), 3)
  delete process.env.PAIRING_MAX_CODES
})
