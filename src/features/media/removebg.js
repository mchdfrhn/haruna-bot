import axios from 'axios'
import { logger } from '#helpers/logger.js'
import SETTINGS from '#environment/settings.js'

const ENDPOINT = 'https://api.remove.bg/v1.0/removebg'
const MAX_INPUT_BYTES = 12 * 1024 * 1024 // remove.bg limit: 12 MB

class RemoveBgService {
  isAvailable() { return !!SETTINGS.removeBgKey }

  /**
   * Remove background from an image buffer.
   * @param {Buffer} buffer  input image (jpg/png/webp)
   * @returns {Promise<Buffer>} transparent PNG
   */
  async remove(buffer) {
    if (!this.isAvailable()) throw new Error('Fitur removebg belum aktif — tambahkan REMOVEBG_API_KEY di .env')
    if (!buffer?.length) throw new Error('Gambar kosong.')
    if (buffer.length > MAX_INPUT_BYTES) throw new Error('Ukuran gambar maksimal 12 MB.')

    const form = new FormData()
    form.append('image_file', new Blob([buffer]), 'image')
    form.append('size', 'auto')
    form.append('format', 'png')

    try {
      const { data } = await axios.post(ENDPOINT, form, {
        headers: { 'X-Api-Key': SETTINGS.removeBgKey },
        responseType: 'arraybuffer',
        timeout: 60_000,
      })
      return Buffer.from(data)
    } catch (err) {
      const status = err.response?.status
      let detail = ''
      try { detail = JSON.parse(Buffer.from(err.response?.data ?? '').toString())?.errors?.[0]?.title ?? '' } catch {}
      logger.warn(`[RemoveBG] ${status ?? 'network'} ${detail || err.message}`)

      if (status === 402) throw new Error('Kuota remove.bg habis.')
      if (status === 403) throw new Error('API key remove.bg tidak valid.')
      if (status === 429) throw new Error('Terlalu banyak request, coba lagi nanti.')
      if (status === 400) throw new Error(detail || 'Gambar tidak bisa diproses (objek tidak terdeteksi?).')
      throw new Error('Gagal menghapus background, coba lagi nanti.')
    }
  }
}

export const removeBgService = new RemoveBgService()
