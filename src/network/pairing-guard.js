// Every pairing code WhatsApp issues counts against the number. Without a cap,
// an unattended bot keeps asking for codes (and a container restart policy
// resets any in-memory cap), until WhatsApp answers "try again later".
// After PAIRING_MAX_CODES codes without a successful link the bot stops asking
// and stays idle; restart the container to get a new code.
const DEFAULT_MAX = 3

let issued = 0

export function pairingMaxCodes() {
  const n = Number(process.env.PAIRING_MAX_CODES)
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_MAX
}

export function canRequestPairingCode() {
  return issued < pairingMaxCodes()
}

export function notePairingCode() {
  issued++
}

export function pairingGivenUp() {
  return issued >= pairingMaxCodes()
}

export function pairingCodesIssued() {
  return issued
}

export function resetPairingGuard() {
  issued = 0
}
