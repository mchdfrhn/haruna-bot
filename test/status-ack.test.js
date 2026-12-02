import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { ackStatusStanzas } from '#network/status-ack.js'

const node = {
  tag: 'status',
  attrs: { id: 'AC01', from: 'status@broadcast', participant: '100@lid', type: 'media', t: '1' },
}

function fakeSock() {
  const sent = []
  return { sent, ws: new EventEmitter(), authState: { creds: { me: { id: '1:1@s.whatsapp.net' } } }, sendNode: async (n) => { sent.push(n) } }
}

test('acks a top-level <status> stanza', () => {
  const sock = fakeSock()
  ackStatusStanzas(sock)
  sock.ws.emit('CB:status', node)
  assert.deepEqual(sock.sent, [{
    tag: 'ack',
    attrs: { id: 'AC01', to: 'status@broadcast', class: 'status', participant: '100@lid', type: 'media' },
  }])
})

test('steps aside when Baileys handles <status> itself', () => {
  const sock = fakeSock()
  sock.ws.on('CB:status', () => {})
  ackStatusStanzas(sock)
  sock.ws.emit('CB:status', node)
  assert.equal(sock.sent.length, 0)
})

test('a failed ack does not become an unhandled rejection', async () => {
  const sock = fakeSock()
  sock.sendNode = async () => { throw new Error('Connection Closed') }
  ackStatusStanzas(sock)
  sock.ws.emit('CB:status', node)
  await new Promise(resolve => setImmediate(resolve))
})
