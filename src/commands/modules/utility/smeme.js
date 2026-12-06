import { toStickerBuffer } from '#features/media/sticker.js'
import { parseCaption } from '#features/media/caption.js'

const USAGE = [
  '*Sticker bertulisan* — cara pakai:',
  '• Kirim/reply gambar atau video dengan `!smeme <teks>` → teks di bawah',
  '• `!smeme teks atas|teks bawah` → teks di atas dan bawah',
  '• `!smeme teks atas|` → teks di atas saja',
].join('\n')

export default {
  name: 'smeme',
  aliases: ['stext', 'stikerteks', 'stickertext'],
  category: 'utility',
  description: 'Buat stiker kotak dari gambar/video dengan tulisan ala meme (putih bergaris hitam, maks 150 karakter). Di sini tanda | memisahkan teks atas dan bawah',
  usage: ['smeme <teks bawah>', 'smeme <teks atas>|<teks bawah>', 'smeme <teks atas>|'],
  examples: ['(reply gambar) !smeme loh ya boleh lah wong ditawari', '(reply gambar) !smeme kalau aku|ya aku'],
  cooldown: 10_000,

  async execute(ctx) {
    const caption = parseCaption(ctx.rawArgs ?? '')
    if (!ctx.hasMedia() || !caption) return ctx.usage(USAGE)

    const mime = ctx.msg.isMedia ? ctx.msg.mimetype : ctx.quoted?.mimetype
    if (mime && (!/^(image|video)\//.test(mime) || mime === 'image/webp')) return ctx.usage('❌ Hanya gambar atau video yang bisa dijadikan stiker (bukan stiker).')
    if (caption.top.length + caption.bottom.length > 150) return ctx.usage('❌ Teks terlalu panjang (maks 150 karakter).')

    await ctx.react('⏳')
    await ctx.typing()

    try {
      const buffer = await ctx.downloadMedia()
      if (!buffer) return ctx.usage('❌ Gagal mengunduh media.')

      const sticker = await toStickerBuffer(buffer, { caption })
      await ctx.send({ sticker, mimetype: 'image/webp' })
      await ctx.react('✅')
    } catch (err) {
      await ctx.react('❌')
      await ctx.reply(`❌ Gagal membuat stiker: ${err.message}`)
    }
  },
}
