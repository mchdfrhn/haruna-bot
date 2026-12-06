import { fetchLatestWaWebVersion, fetchLatestBaileysVersion } from 'baileys'

// WhatsApp rejects outdated WA Web versions with "405 Connection Failure".
// fetchLatestBaileysVersion() 404s since Baileys moved to a monorepo
// (WhiskeySockets/Baileys#2987) and then silently returns its bundled, stale
// version, so ask web.whatsapp.com first. WA_VERSION=2.3000.x pins it by hand.
export async function resolveWaVersion({
  override = process.env.WA_VERSION,
  fetchers = [fetchLatestWaWebVersion, fetchLatestBaileysVersion],
} = {}) {
  const pinned = parseVersion(override)
  if (pinned) return { version: pinned, source: 'env' }

  let fallback
  for (const fetcher of fetchers) {
    try {
      const res = await fetcher({})
      if (!Array.isArray(res?.version)) continue
      if (res.isLatest) return { version: res.version, source: fetcher.name }
      fallback ??= { version: res.version, source: `${fetcher.name} (bundled)` }
    } catch {}
  }
  if (fallback) return fallback
  throw new Error('Could not determine a WhatsApp Web version')
}

function parseVersion(value) {
  if (!value) return null
  const parts = String(value).trim().split('.').map(Number)
  return parts.length === 3 && parts.every(Number.isInteger) ? parts : null
}
