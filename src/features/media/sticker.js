import fs from 'fs'
import path from 'path'
import { randomBytes } from 'crypto'
import ff from 'fluent-ffmpeg'
import webp from 'node-webpmux'
import { fileTypeFromBuffer } from 'file-type'
import { logger } from '#helpers/logger.js'
import SETTINGS from '#environment/settings.js'
import { captionFilter } from '#features/media/caption.js'

const TEMP_DIR = path.join(process.cwd(), 'temp')
try { fs.mkdirSync(TEMP_DIR, { recursive: true }) } catch {}

function getRandom(ext) { return `${randomBytes(6).toString('hex')}.${ext}` }

const rm = (...files) => files.forEach(f => fs.promises.unlink(f).catch(() => {}))

// Potong tengah (center-crop) jadi persegi penuh, tanpa ruang kosong/transparan di sisi.
const squareCrop = size => `scale=${size}:${size}:force_original_aspect_ratio=increase,crop=${size}:${size}`

// WhatsApp: sticker statis maks 100 KB
const MAX_STATIC_BYTES = 95 * 1024
const IMAGE_QUALITY = [80, 65, 50, 35]

function runFfmpeg(input, output, options, format) {
  return new Promise((resolve, reject) => {
    const cmd = ff(input).on('error', reject).on('end', () => resolve(true)).addOutputOptions(options)
    if (format) cmd.toFormat(format)
    cmd.save(output)
  })
}

export async function imageToWebp(media, caption) {
  const tmpOut = path.join(TEMP_DIR, getRandom('webp'))
  const tmpIn = path.join(TEMP_DIR, getRandom('jpg'))
  fs.writeFileSync(tmpIn, media)
  const text = caption ? captionFilter(caption) : null
  try {
    let out
    for (const q of IMAGE_QUALITY) {
      await runFfmpeg(tmpIn, tmpOut, ['-vf', [squareCrop(512), text?.filter, 'format=rgba'].filter(Boolean).join(','), '-frames:v', '1',
        '-c:v', 'libwebp', '-lossless', '0', '-q:v', String(q)], 'webp')
      out = fs.readFileSync(tmpOut)
      if (out.length <= MAX_STATIC_BYTES) return out
    }
    return out
  } finally { rm(tmpIn, tmpOut); text?.cleanup() }
}

export const VIDEO_STICKER_SECONDS = 5
// Batas WhatsApp untuk sticker animasi; dipakai sticker bersuara agar animasinya lebih panjang
export const MAX_VIDEO_STICKER_SECONDS = 10
// WhatsApp menolak / memutar patah-patah sticker animasi > 500 KB; sisakan ruang untuk EXIF.
const MAX_ANIMATED_BYTES = 450 * 1024
// [sisi px, fps, kualitas] — dicoba berurutan sampai hasilnya muat (tiap langkah < 1 detik)
const VIDEO_LADDER = [
  [512, 15, 60], [512, 15, 45], [512, 12, 40], [384, 12, 40],
  [384, 12, 30], [320, 10, 30], [256, 10, 25],
  // untuk animasi panjang (s.d. 10 detik)
  [256, 8, 20], [224, 8, 20], [192, 8, 15],
]

function videoFilter(size, fps, textFilter) {
  // Lossy WebP berwarna penuh + alpha. Jangan pakai palettegen (trik GIF): dithering-nya membuat file membengkak.
  return [`fps=${fps}`, squareCrop(size), textFilter, 'format=rgba'].filter(Boolean).join(',')
}

export async function videoToWebp(media, seconds = VIDEO_STICKER_SECONDS, caption) {
  const tmpOut = path.join(TEMP_DIR, getRandom('webp'))
  const tmpIn = path.join(TEMP_DIR, getRandom('mp4'))
  fs.writeFileSync(tmpIn, media)
  const text = caption ? captionFilter(caption) : null
  try {
    let out
    for (const [size, fps, q] of VIDEO_LADDER) {
      await runFfmpeg(tmpIn, tmpOut, ['-t', String(Math.min(seconds, MAX_VIDEO_STICKER_SECONDS)), '-an', '-vf', videoFilter(size, fps, text?.filter),
        '-c:v', 'libwebp', '-lossless', '0', '-q:v', String(q), '-compression_level', '4', '-loop', '0'], 'webp')
      out = fs.readFileSync(tmpOut)
      if (out.length <= MAX_ANIMATED_BYTES) return out
      logger.debug(`[Sticker] ${size}px ${fps}fps q${q} = ${Math.round(out.length / 1024)}KB, terlalu besar`)
    }
    return out // langkah terakhir; sangat jarang masih di atas batas
  } finally { rm(tmpIn, tmpOut); text?.cleanup() }
}

// Stiker (webp) → gambar PNG. Untuk stiker animasi, hanya frame pertama yang diambil.
export async function webpToPng(media) {
  const tmpOut = path.join(TEMP_DIR, getRandom('png'))
  const tmpIn = path.join(TEMP_DIR, getRandom('webp'))
  const tmpRaw = path.join(TEMP_DIR, getRandom('rgba'))
  fs.writeFileSync(tmpIn, media)
  try {
    try {
      await runFfmpeg(tmpIn, tmpOut, ['-frames:v', '1'], 'image2')
    } catch {
      // ffmpeg tidak bisa decode WebP animasi → ambil frame pertama (RGBA mentah) lewat node-webpmux
      await webp.Image.initLib()
      const img = new webp.Image()
      await img.load(media)
      if (!img.hasAnim) throw new Error('File stiker tidak valid.')
      fs.writeFileSync(tmpRaw, await img.getFrameData(0))
      await new Promise((resolve, reject) => {
        ff(tmpRaw).inputOptions(['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${img.width}x${img.height}`])
          .on('error', reject).on('end', resolve).addOutputOptions(['-frames:v', '1']).save(tmpOut)
      })
    }
    return fs.readFileSync(tmpOut)
  } finally { rm(tmpIn, tmpOut, tmpRaw) }
}

export async function writeExif(media, metadata = {}) {
  let wMedia
  if (/webp/.test(media.mimetype)) wMedia = media.data
  else if (/image/.test(media.mimetype)) wMedia = await imageToWebp(media.data, metadata.caption)
  else if (/video/.test(media.mimetype)) wMedia = await videoToWebp(media.data, metadata.videoSeconds, metadata.caption)
  else throw new Error('Format media tidak didukung untuk sticker.')

  const tmpOut = path.join(TEMP_DIR, getRandom('webp'))
  const tmpIn = path.join(TEMP_DIR, getRandom('webp'))
  fs.writeFileSync(tmpIn, wMedia)

  const owner = SETTINGS.ownerNumber?.[0]?.split('@')[0] ?? ''
  const opt = {
    packId: metadata.packId ?? `https://wa.me/${owner}`,
    packName: metadata.packName ?? SETTINGS.botName,
    packPublish: metadata.packPublish ?? SETTINGS.botName,
    packEmail: metadata.packEmail ?? '', packWebsite: metadata.packWebsite ?? '',
    androidApp: metadata.androidApp ?? '', iOSApp: metadata.iOSApp ?? '',
    emojis: metadata.emojis ?? ['🤖'], isAvatar: metadata.isAvatar ?? 0,
  }

  const json = {
    'sticker-pack-id': opt.packId, 'sticker-pack-name': opt.packName,
    'sticker-pack-publisher': opt.packPublish, 'sticker-pack-publisher-email': opt.packEmail,
    'sticker-pack-publisher-website': opt.packWebsite, 'android-app-store-link': opt.androidApp,
    'ios-app-store-link': opt.iOSApp, emojis: opt.emojis, 'is-avatar-sticker': opt.isAvatar,
  }

  const exifAttr = Buffer.from([0x49,0x49,0x2a,0x00,0x08,0x00,0x00,0x00,0x01,0x00,0x41,0x57,0x07,0x00,0x00,0x00,0x00,0x00,0x16,0x00,0x00,0x00])
  const jsonBuff = Buffer.from(JSON.stringify(json), 'utf-8')
  const exif = Buffer.concat([exifAttr, jsonBuff])
  exif.writeUIntLE(jsonBuff.length, 14, 4)

  try {
    const img = new webp.Image()
    await img.load(tmpIn)
    img.exif = exif
    await img.save(tmpOut)
    return fs.readFileSync(tmpOut)
  } finally { rm(tmpIn, tmpOut) }
}

export async function toStickerBuffer(buffer, meta = {}) {
  const type = await fileTypeFromBuffer(buffer)
  if (!type) throw new Error('Tidak bisa detect tipe file.')
  return writeExif({ data: buffer, mimetype: type.mime }, {
    packName: meta.packName ?? SETTINGS.botName,
    packPublish: meta.packPublish ?? SETTINGS.botName,
    emojis: meta.emojis ?? ['🤖'],
    videoSeconds: meta.videoSeconds,
    caption: meta.caption,
  })
}
