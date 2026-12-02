import { buildAckStanza } from 'baileys'
import { logger } from '#helpers/logger.js'

// WhatsApp delivers some contacts' statuses as a top-level <status> stanza. Baileys (up to 7.0.0) has no
// handler for it and never acks it, so the server closes the stream ~50 minutes later ("Stream Errored (ack)").
// The bot does not use statuses, so they are acked without being decoded.
// https://github.com/WhiskeySockets/Baileys/issues/2858
export function ackStatusStanzas(sock) {
  // A Baileys release with its own handler must not get a second ack from us.
  if (sock.ws.listenerCount('CB:status') > 0) return

  sock.ws.on('CB:status', async (node) => {
    try {
      await sock.sendNode(buildAckStanza(node, undefined, sock.authState.creds.me?.id))
      logger.debug({ id: node.attrs.id }, 'Status stanza acked')
    } catch (err) {
      logger.warn({ err: err.message, id: node.attrs.id }, 'Failed to ack status stanza')
    }
  })
}
