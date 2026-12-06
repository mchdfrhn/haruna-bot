/**
 * Teks ala meme/sticker (putih tebal, garis tepi hitam) untuk sticker gambar & video.
 * Dirender lewat filter `ass` (libass) agar teks panjang otomatis turun baris.
 */
import fs from 'fs'
import path from 'path'
import { randomBytes } from 'crypto'
import { fileURLToPath } from 'url'

const TEMP_DIR = path.join(process.cwd(), 'temp')
const FONTS_DIR = fileURLToPath(new URL('../../assets/fonts/', import.meta.url))
const RES = 512 // koordinat ASS; libass menskalakan ke ukuran frame sebenarnya

// Path di dalam argumen filter ffmpeg: escape \ : ' 
const filterPath = p => p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")

// Cegah tag override ASS ({...}, \N, dst.) dari input pengguna
const assText = t => t.trim().replace(/\\/g, '/').replace(/\{/g, '(').replace(/\}/g, ')').replace(/\r?\n/g, '\\N')

function fontSize(text) {
  const n = text.length
  return n <= 15 ? 54 : n <= 30 ? 46 : n <= 60 ? 38 : n <= 100 ? 32 : 26
}

/**
 * Pisahkan "atas|bawah". Tanpa "|" → semua teks di bawah.
 * @returns {{ top: string, bottom: string } | null}
 */
export function parseCaption(raw = '') {
  const text = raw.trim()
  if (!text) return null
  if (!text.includes('|')) return { top: '', bottom: text }
  const [top, ...rest] = text.split('|')
  const caption = { top: top.trim(), bottom: rest.join('|').trim() }
  return caption.top || caption.bottom ? caption : null
}

/**
 * Tulis file ASS untuk caption.
 * @returns {{ filter: string, cleanup: () => void }}  filter untuk ditambahkan ke -vf
 */
export function captionFilter({ top = '', bottom = '' }) {
  const file = path.join(TEMP_DIR, `${randomBytes(6).toString('hex')}.ass`)
  const style = (name, align, text) =>
    // Name, Fontname, Fontsize, Primary, Secondary, Outline, Back, Bold, Italic, Underline, StrikeOut,
    // ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
    `Style: ${name},Noto Sans,${fontSize(text)},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,` +
    `100,100,0,0,1,3.5,1,${align},20,20,22,1`
  const event = (name, text) => `Dialogue: 0,0:00:00.00,9:59:59.00,${name},,0,0,0,,${assText(text)}`

  const ass = [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${RES}`, `PlayResY: ${RES}`, 'WrapStyle: 0', 'ScaledBorderAndShadow: yes', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, ' +
      'StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    style('Top', 8, top), style('Bottom', 2, bottom), '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...(top ? [event('Top', top)] : []), ...(bottom ? [event('Bottom', bottom)] : []), '',
  ].join('\n')

  fs.writeFileSync(file, ass)
  return {
    filter: `ass='${filterPath(file)}':fontsdir='${filterPath(FONTS_DIR)}'`,
    cleanup: () => fs.promises.unlink(file).catch(() => {}),
  }
}
