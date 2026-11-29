/**
 * Sound stickers (sticker yang memutar audio saat diketuk).
 *
 * Format ini belum ada di WAProto baileys 7.0.0-rc14, jadi dikirim lewat patch kecil pada
 * proto.Message.encode. Struktur hasil reverse-engineering komunitas
 * (https://github.com/WhiskeySockets/Baileys/issues/2932):
 *
 *   Message.134 { 1: Message { 26: StickerMessage { ...field biasa, 24: 0, 26: AudioMessage } } }
 *
 * Patch hanya mengubah pesan yang stickerMessage-nya didaftarkan lewat sendSoundSticker();
 * pesan lain di-encode persis seperti biasa.
 */
import fs from 'fs'
import path from 'path'
import { randomBytes } from 'crypto'
import ff from 'fluent-ffmpeg'
import { fileTypeFromBuffer } from 'file-type'
import { proto, generateWAMessage, prepareWAMessageMedia } from 'baileys'
import { logger } from '#helpers/logger.js'

const TEMP_DIR = path.join(process.cwd(), 'temp')
try { fs.mkdirSync(TEMP_DIR, { recursive: true }) } catch {}

export const AUDIO_MIMETYPE = 'audio/ogg; codecs=opus' // "audio/ogg" saja → sticker tampil tapi tanpa suara
export const MAX_AUDIO_SECONDS = 10
const MAX_AUDIO_BYTES = 950_000 // batas WhatsApp ~1 MB

// stickerMessage object → AudioMessage yang harus disisipkan saat encode
const pending = new WeakMap()

// ─── protobuf helpers ────────────────────────────────────────────────────────

function varint(n) {
  const out = []
  while (n > 0x7f) { out.push((n & 0x7f) | 0x80); n >>>= 7 }
  out.push(n)
  return Buffer.from(out)
}
const tag = (field, wireType) => varint((field << 3) | wireType)
const lenField = (field, bytes) => Buffer.concat([tag(field, 2), varint(bytes.length), bytes])

/** Bytes untuk Message.134: { 1: Message { 26: StickerMessage + {24: 0, 26: AudioMessage} } } */
function buildSoundStickerWrapper(stickerMessage, audioMessage) {
  const sticker = Buffer.concat([
    proto.Message.StickerMessage.encode(stickerMessage).finish(),
    tag(24, 0), varint(0),
    lenField(26, proto.Message.AudioMessage.encode(audioMessage).finish()),
  ])
  return lenField(1, lenField(26, sticker))
}

/** True bila WAProto yang terpasang sudah mengenal StickerMessage.26 (audio) secara native. */
function hasNativeSupport() {
  const probe = lenField(26, proto.Message.AudioMessage.encode({ mimetype: 'probe' }).finish())
  const decoded = proto.Message.StickerMessage.decode(probe)
  return Object.values(decoded).some(v => v instanceof proto.Message.AudioMessage)
}

let patchState = null // 'patched' | 'native'

export function installSoundStickerPatch() {
  if (patchState) return patchState
  if (hasNativeSupport()) {
    logger.warn('[SoundSticker] WAProto sudah mendukung sticker audio secara native — patch tidak dipasang, sesuaikan sound-sticker.js')
    return (patchState = 'native')
  }

  const originalEncode = proto.Message.encode
  proto.Message.encode = function encode(m, w) {
    const audio = m?.stickerMessage ? pending.get(m.stickerMessage) : undefined
    if (!audio) return originalEncode.call(this, m, w)

    const { stickerMessage, ...rest } = m
    const writer = originalEncode.call(this, rest, w)
    const wrapper = buildSoundStickerWrapper(stickerMessage, audio)
    return writer.uint32((134 << 3) | 2).bytes(wrapper)
  }
  logger.debug('[SoundSticker] proto.Message.encode patched')
  return (patchState = 'patched')
}

// ─── media ───────────────────────────────────────────────────────────────────

function tmp(ext) { return path.join(TEMP_DIR, `${randomBytes(6).toString('hex')}.${ext}`) }

function probeDuration(file) {
  return new Promise(resolve => ff.ffprobe(file, (err, data) => resolve(err ? null : Number(data?.format?.duration) || null)))
}

/**
 * Ambil audio dari video/audio apa pun → OGG/Opus mono.
 * @param {number} [maxSeconds]  untuk sticker dari video, samakan dengan durasi animasinya
 * @returns {Promise<{ audio: Buffer, seconds: number }>}
 */
export async function toStickerAudio(buffer, { maxSeconds = MAX_AUDIO_SECONDS } = {}) {
  const type = await fileTypeFromBuffer(buffer)
  const tmpIn = tmp(type?.ext ?? 'bin')
  const tmpOut = tmp('ogg')
  fs.writeFileSync(tmpIn, buffer)
  try {
    await new Promise((resolve, reject) => {
      ff(tmpIn)
        .on('error', (err) => reject(/matches no streams|does not contain any stream/i.test(err.message)
          ? new Error('Media tidak punya audio.') : err))
        .on('end', resolve)
        // -vn/-map: buang video & cover art (stream Theora membuat audio tidak diputar)
        .addOutputOptions(['-vn', '-map', '0:a:0', '-map_metadata', '-1', '-c:a', 'libopus', '-b:a', '64k',
          '-ac', '1', '-ar', '48000', '-t', String(maxSeconds)])
        .toFormat('ogg').save(tmpOut)
    })
    const audio = fs.readFileSync(tmpOut)
    if (audio.length > MAX_AUDIO_BYTES) throw new Error('Audio terlalu besar untuk sticker.')
    const seconds = Math.max(1, Math.round(await probeDuration(tmpOut) ?? maxSeconds))
    return { audio, seconds }
  } finally {
    fs.promises.unlink(tmpIn).catch(() => {}); fs.promises.unlink(tmpOut).catch(() => {})
  }
}

/**
 * Kirim sticker bersuara.
 * @param {import('baileys').WASocket} sock
 * @param {string} jid
 * @param {Buffer} sticker  webp (sudah berisi EXIF)
 * @param {{ audio: Buffer, seconds: number }} sound  hasil toStickerAudio()
 * @param {{ quoted?: object }} [options]
 */
export async function sendSoundSticker(sock, jid, sticker, sound, { quoted } = {}) {
  if (installSoundStickerPatch() !== 'patched') throw new Error('Sticker bersuara belum didukung versi baileys ini.')

  const { audioMessage } = await prepareWAMessageMedia(
    { audio: sound.audio, mimetype: AUDIO_MIMETYPE, ptt: false, seconds: sound.seconds },
    { upload: sock.waUploadToServer, logger },
  )
  const msg = await generateWAMessage(jid, { sticker }, {
    userJid: sock.user?.id, upload: sock.waUploadToServer, quoted, logger,
  })
  if (!msg.message?.stickerMessage) throw new Error('Gagal membuat pesan sticker.')
  if (sticker.includes('ANIM')) msg.message.stickerMessage.isAnimated = true // seperti sticker dari klien asli

  pending.set(msg.message.stickerMessage, audioMessage)
  await sock.relayMessage(jid, msg.message, { messageId: msg.key.id })
  return msg
}
