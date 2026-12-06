import { DisconnectReason } from 'baileys'
import fsp from 'fs/promises'
import path from 'path'
import { logger } from '#helpers/logger.js'
import { resolveOwnerLids } from '#helpers/owner.js'
import SETTINGS from '#environment/settings.js'
import { pairingGivenUp, pairingCodesIssued } from '#network/pairing-guard.js'
import { RECONNECT_MAX_RETRIES, RECONNECT_INTERVAL } from '#environment/limits.js'

let retries = 0
let reconnectTimer = null
let everConnected = false

function getStatusCode(err) {
  if (!err) return 0
  if (typeof err.output?.statusCode === 'number') return err.output.statusCode
  if (typeof err.statusCode === 'number') return err.statusCode
  if (err.status && typeof err.status === 'number') return err.status
  if (err.httpCode && typeof err.httpCode === 'number') return err.httpCode
  if (err.code && typeof err.code === 'number') return err.code
  return 0
}

export async function onConnectionUpdate(update, restart, sock) {
  const { connection, lastDisconnect, receivedPendingNotifications, qr } = update

  if (receivedPendingNotifications && !sock?.authState?.creds?.myAppStateKeyId) {
    sock?.ev?.flush()
  }

  if (!SETTINGS.pairingNumber && qr) logger.info('QR Code ready')

  if (connection) logger.info('Connection: %s', connection)

  if (connection === 'open') {
    retries = 0
    everConnected = true
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }
    logger.info('WhatsApp Connected')
    try { await fsp.mkdir('./temp', { recursive: true }) } catch {}
    resolveOwnerLids(sock).catch(() => {})
    return
  }

  if (connection === 'close') {
    const statusCode = getStatusCode(lastDisconnect?.error)

    logger.warn({ statusCode, reason: resolveReason(statusCode) }, 'Connection closed')

    // Still pairing and out of codes: stay idle instead of reconnecting, and do
    // not exit (the restart policy would start a new round of codes).
    if (!everConnected && SETTINGS.pairingNumber && pairingGivenUp()) {
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }
      await clearSessionFiles()
      logger.error('Pairing: %d codes issued without a link, stopped asking WhatsApp for new ones. Restart the container to get a new code.', pairingCodesIssued())
      return
    }

    switch (statusCode) {
      case DisconnectReason.connectionClosed:
      case DisconnectReason.connectionLost:
      case DisconnectReason.timedOut:
      case 408:
      case 405:
      case 503:
      // 500 is also Baileys' fallback for any stream error without a code, so it does not mean the login is invalid.
      case DisconnectReason.badSession:
        logger.warn('Connection lost, reconnecting...')
        return reconnect(restart)

      case DisconnectReason.restartRequired:
      case 428:
      case 515:
        logger.info('Restart required')
        return restart()

      case DisconnectReason.loggedOut:
      case 401:
        if (!everConnected) {
          // The expired code left creds (me, pairing keys) behind; logging in
          // with them only yields 401 again, so start the next attempt clean.
          await clearSessionFiles()
          logger.warn('Pairing expired, retrying...')
          if (reconnectTimer) clearTimeout(reconnectTimer)
          reconnectTimer = setTimeout(restart, 2000)
          return
        }
        logger.error('Session logged out')
        try { await fsp.rm(SETTINGS.sessionPath, { recursive: true, force: true }) } catch {}
        process.exit(1)

      case DisconnectReason.forbidden:
      case 403:
        logger.error('WhatsApp banned / forbidden')
        try { await fsp.rm(SETTINGS.sessionPath, { recursive: true, force: true }) } catch {}
        process.exit(1)

      case DisconnectReason.multideviceMismatch:
      case 405:
        logger.error('Multi-device mismatch')
        try { await fsp.rm(SETTINGS.sessionPath, { recursive: true, force: true }) } catch {}
        process.exit(1)

      default:
        logger.warn('Unknown disconnect: %d', statusCode)
        return reconnect(restart)
    }
  }
}

async function reconnect(restart) {
  if (retries >= RECONNECT_MAX_RETRIES) {
    logger.fatal('Max reconnect reached')
    process.exit(1)
  }
  retries++
  const delay = RECONNECT_INTERVAL * retries
  logger.info('Reconnecting in %dms (%d/%d)', delay, retries, RECONNECT_MAX_RETRIES)
  if (reconnectTimer) clearTimeout(reconnectTimer)
  reconnectTimer = setTimeout(() => restart(), delay)
}

// Empties the session folder but keeps the folder itself: it is usually a
// bind mount, which cannot be removed from inside the container.
async function clearSessionFiles() {
  const dir = SETTINGS.sessionPath
  const entries = await fsp.readdir(dir).catch(() => [])
  await Promise.all(entries.map((e) => fsp.rm(path.join(dir, e), { recursive: true, force: true }).catch(() => {})))
}

export function cleanupConnectionWatcher() {
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }
}

function resolveReason(code) {
  const entry = Object.entries(DisconnectReason).find(([, v]) => v === code)
  return entry?.[0] ?? 'Unknown'
}
