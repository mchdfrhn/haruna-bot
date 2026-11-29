import { removeBgService } from '#features/media/removebg.js'

export default {
  name: 'removebg',
  aliases: ['rmbg', 'nobg', 'hapusbg'],
  category: 'utility',
  description: 'Hapus background foto (hasil PNG transparan)',
  usage: ['removebg'],
  examples: ['(kirim gambar dengan caption) !removebg', '(reply gambar) !removebg'],
  cooldown: 15_000,

  async execute(ctx) {
    const isImage = ctx.msg.type === 'imageMessage' || (!ctx.msg.isMedia && ctx.quoted?.type === 'imageMessage')
    if (!isImage) return ctx.usage('Kirim gambar dengan caption `!removebg`, atau *reply* gambar dengan `!removebg`.')
    if (!removeBgService.isAvailable()) return ctx.usage('❌ Fitur removebg belum aktif — owner perlu mengisi `REMOVEBG_API_KEY` di .env')

    await ctx.react('⏳')

    try {
      const buffer = await ctx.downloadMedia()
      if (!buffer) return ctx.usage('❌ Gagal mengunduh gambar.')

      const png = await removeBgService.remove(buffer)

      // Dikirim sebagai dokumen agar transparansi PNG tidak hilang oleh kompresi WhatsApp
      await ctx.sendMedia('document', png, '✅ Background berhasil dihapus', {
        mimetype: 'image/png',
        fileName: `removebg-${Date.now()}.png`,
      })
      await ctx.react('✅')
    } catch (err) {
      await ctx.react('❌')
      await ctx.reply(`❌ Gagal menghapus background: ${err.message}`)
    }
  },
}
