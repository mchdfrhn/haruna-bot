import { downloadMediaMessage } from 'baileys'
import { toStickerBuffer, MAX_VIDEO_STICKER_SECONDS } from '#features/media/sticker.js'
import { toStickerAudio, sendSoundSticker, MAX_AUDIO_SECONDS } from '#features/media/sound-sticker.js'
import { logger } from '#helpers/logger.js'

const VISUAL = new Set(['imageMessage', 'videoMessage', 'stickerMessage'])

const USAGE = [
  '*Sticker bersuara* — cara pakai:',
  `• Kirim/reply *video* dengan \`!ssound\` → sticker + suara dari video`,
  '• Reply *audio/voice note* dengan *gambar/video* ber-caption `!ssound` → sticker + audio itu',
  `_Animasi maks ${MAX_VIDEO_STICKER_SECONDS} detik (diulang), audio maks ${MAX_AUDIO_SECONDS} detik. Suara diputar saat sticker diketuk (butuh WhatsApp versi terbaru)._`,
].join('\n')

export default {
  name: 'ssound',
  aliases: ['sv', 'ssuara', 'stikersuara', 'soundsticker'],
  category: 'utility',
  description: `Buat stiker bersuara dari video, atau gambar/video + audio/voice note. Animasi maks ${MAX_VIDEO_STICKER_SECONDS} detik (diulang), audio maks ${MAX_AUDIO_SECONDS} detik; suara diputar saat stiker diketuk`,
  usage: ['ssound', 'ssound <nama pack>'],
  examples: ['(reply video) !ssound', '(reply voice note, kirim gambar ber-caption) !ssound', '(reply video) !ssound Koleksiku'],
  cooldown: 15_000,

  async execute(ctx) {
    const own = ctx.msg
    const q = ctx.quoted
    const dl = (target) => downloadMediaMessage(target, 'buffer', {}, { logger, reuploadRequest: ctx.sock.updateMediaMessage })
    const ownTarget = { key: ctx.raw.key, message: ctx.raw.message }
    const quotedTarget = q ? { key: q.key, message: q.message } : null

    // Gambar sticker: media di pesan ini, atau media yang di-reply
    const visual = VISUAL.has(own.type) ? { type: own.type, target: ownTarget }
      : VISUAL.has(q?.type) ? { type: q.type, target: quotedTarget }
      : null
    // Suara: audio yang di-reply, atau suara dari video itu sendiri
    const sound = q?.type === 'audioMessage' && visual?.target !== quotedTarget ? quotedTarget
      : visual?.type === 'videoMessage' ? visual.target
      : null

    if (!visual || !sound) return ctx.usage(USAGE)

    await ctx.react('⏳')
    await ctx.typing()

    try {
      const visualBuf = await dl(visual.target)
      const soundBuf = sound === visual.target ? visualBuf : await dl(sound)
      if (!visualBuf || !soundBuf) return ctx.usage('❌ Gagal mengunduh media.')

      const packName = ctx.rawArgs?.trim()
      const meta = {
        ...(packName ? { packName, packPublish: ctx.pushName || 'HarunaBot' } : {}),
        emojis: ['🔊'],
        videoSeconds: MAX_VIDEO_STICKER_SECONDS, // animasi sepanjang mungkin; audio boleh lebih panjang (animasi diulang)
      }
      const [sticker, audio] = await Promise.all([
        toStickerBuffer(visualBuf, meta),
        toStickerAudio(soundBuf, { maxSeconds: MAX_AUDIO_SECONDS }),
      ])

      await sendSoundSticker(ctx.sock, ctx.jid, sticker, audio, { quoted: ctx.raw })
      await ctx.react('✅')
    } catch (err) {
      await ctx.react('❌')
      await ctx.reply(`❌ Gagal membuat sticker bersuara: ${err.message}`)
    }
  },
}
