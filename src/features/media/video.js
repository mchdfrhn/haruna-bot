/**
 * Normalisasi video hasil downloader agar aman diputar di WhatsApp.
 *
 * File mentah dari TikTok/IG/FB sering punya audio dengan timestamp bolong / edit list aneh,
 * codec HEVC, atau moov atom di akhir file. Di WhatsApp efeknya: suara hilang setelah
 * beberapa detik sementara gambar tetap jalan. Di sini:
 *   - audio selalu di-encode ulang ke AAC-LC 44.1 kHz stereo dengan aresample async
 *     (mengisi celah & menyamakan timestamp dengan video)
 *   - video di-copy bila sudah H.264 yuv420p, selain itu di-encode ulang ke H.264
 *   - +faststart supaya bisa diputar sambil diunduh
 * Bila ffmpeg gagal, buffer asli dikembalikan (lebih baik terkirim daripada tidak sama sekali).
 */
import fs from 'fs'
import path from 'path'
import { randomBytes } from 'crypto'
import ff from 'fluent-ffmpeg'
import { logger } from '#helpers/logger.js'

const TEMP_DIR = path.join(process.cwd(), 'temp')
try { fs.mkdirSync(TEMP_DIR, { recursive: true }) } catch {}

const tmp = (ext) => path.join(TEMP_DIR, `${randomBytes(6).toString('hex')}.${ext}`)

function probe(file) {
  return new Promise((resolve, reject) => ff.ffprobe(file, (err, data) => (err ? reject(err) : resolve(data))))
}

export async function normalizeVideo(buffer) {
  const tmpIn = tmp('mp4')
  const tmpOut = tmp('mp4')
  fs.writeFileSync(tmpIn, buffer)
  try {
    const info = await probe(tmpIn)
    const v = info.streams.find(s => s.codec_type === 'video')
    const a = info.streams.find(s => s.codec_type === 'audio')
    if (!v) return buffer

    const copyVideo = v.codec_name === 'h264' && v.pix_fmt === 'yuv420p'
    const opts = [
      '-map', '0:v:0', ...(a ? ['-map', '0:a:0'] : []), '-map_metadata', '-1',
      ...(copyVideo
        ? ['-c:v', 'copy']
        : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
          '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2']),
      ...(a
        ? ['-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2', '-af', 'aresample=async=1:first_pts=0']
        : []),
      '-movflags', '+faststart',
    ]

    await new Promise((resolve, reject) => {
      ff(tmpIn).on('error', reject).on('end', resolve).addOutputOptions(opts).toFormat('mp4').save(tmpOut)
    })
    const out = fs.readFileSync(tmpOut)
    logger.debug(`[Video] normalisasi ${v.codec_name}/${a?.codec_name ?? 'no-audio'} → ${copyVideo ? 'copy' : 'h264'}+aac, ${Math.round(buffer.length / 1024)}KB → ${Math.round(out.length / 1024)}KB`)
    return out
  } catch (err) {
    logger.warn({ err: err.message }, '[Video] normalisasi gagal, kirim file asli')
    return buffer
  } finally {
    fs.promises.unlink(tmpIn).catch(() => {}); fs.promises.unlink(tmpOut).catch(() => {})
  }
}
