import { downloadMediaMessage } from 'baileys'
import { isOwnerJid } from '#helpers/owner.js'
import { cooldownModel } from '#storage/models/index.js'
import { logger } from '#helpers/logger.js'
import { normalizeVideo } from '#features/media/video.js'

export function buildContext(s, sock, meta = {}) {
  const { command = null, commandName = command?.name ?? '', prefix = '!' } = meta

  return {
    sock, msg: s, raw: s.raw,
    command, commandName, prefix,
    jid: s.jid, sender: s.sender, fromMe: s.fromMe,
    isGroup: s.isGroup, isPrivate: !s.isGroup,
    text: s.text, args: s.args, rawArgs: s.rawArgs,
    quoted: s.quoted, mentions: s.mentions,
    pushName: s.pushName, timestamp: s.timestamp,

    isOwner: () => {
      if (isOwnerJid(s.sender)) return true
      if (s.senderAlt && isOwnerJid(s.senderAlt)) return true
      if (s.jidAlt && isOwnerJid(s.jidAlt)) return true
      return false
    },

    reply: (content, options = {}) => {
      const body = typeof content === 'string' ? { text: content } : content
      return sock.sendMessage(s.jid, { ...body, ...options }, { quoted: s.raw })
    },

    send: (content, options = {}) => {
      const body = typeof content === 'string' ? { text: content } : content
      return sock.sendMessage(s.jid, { ...body, ...options })
    },

    sendTo: (targetJid, content, options = {}) => {
      const body = typeof content === 'string' ? { text: content } : content
      return sock.sendMessage(targetJid, { ...body, ...options })
    },

    react: (emoji) => sock.sendMessage(s.jid, { react: { text: emoji, key: s.key } }),

    sendMedia: async (type, data, caption = '', options = {}) => {
      // Video mentah dari downloader sering kehilangan suara di WhatsApp → normalisasi dulu
      if (type === 'video' && Buffer.isBuffer(data)) data = await normalizeVideo(data)
      return sock.sendMessage(s.jid, {
        [type]: typeof data === 'string' ? { url: data } : data, caption, ...options,
      }, { quoted: s.raw })
    },

    sendLinkPreview: async (text, url, title, desc, thumbBuffer, quoted = null) => {
      const { prepareWAMessageMedia, generateWAMessageFromContent } = await import('baileys')
      const { imageMessage } = await prepareWAMessageMedia(
        { image: thumbBuffer },
        { upload: sock.waUploadToServer, mediaTypeOverride: 'thumbnail-link' }
      )
      const msg = {
        extendedTextMessage: {
          text: `${url}\n${text}`, matchedText: url, title,
          description: desc, previewType: 0,
          jpegThumbnail: imageMessage.jpegThumbnail || thumbBuffer,
          thumbnailDirectPath: imageMessage.directPath,
          thumbnailSha256: imageMessage.fileSha256,
          thumbnailEncSha256: imageMessage.fileEncSha256,
          mediaKey: imageMessage.mediaKey,
          mediaKeyTimestamp: imageMessage.mediaKeyTimestamp,
          thumbnailHeight: 523, thumbnailWidth: 1024,
        },
      }
      const result = await generateWAMessageFromContent(s.jid, msg, {
        quoted: quoted ?? s.raw, userJid: sock.user?.jid ?? sock.user?.id, upload: sock.waUploadToServer,
      })
      return sock.relayMessage(s.jid, result.message, { messageId: result.key.id })
    },

    // Balas pesan penggunaan & kembalikan cooldown agar user tidak "terkunci" karena salah ketik.
    usage: (text, options = {}) => {
      if (command) cooldownModel.clear(s.sender, command.name)
      const body = typeof text === 'string' ? { text } : text
      return sock.sendMessage(s.jid, { ...body, ...options }, { quoted: s.raw })
    },

    deleteMessage: (msgKey = s.key) => sock.sendMessage(s.jid, { delete: msgKey }),
    hasMedia: () => !!(s.isMedia || s.quoted?.isMedia),
    // Download media dari pesan ini, atau dari pesan yang di-reply. Mengembalikan Buffer / null.
    downloadMedia: async () => {
      const target = s.isMedia ? s.raw
        : s.quoted?.isMedia ? { key: s.quoted.key, message: s.quoted.message }
        : null
      if (!target) return null
      return downloadMediaMessage(target, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage })
    },
    typing: () => sock.sendPresenceUpdate('composing', s.jid),
    stopTyping: () => sock.sendPresenceUpdate('paused', s.jid),
    markRead: () => sock.readMessages([s.key]),
  }
}
