/**
 * VietQR (NAPAS 247) payload: the EMVCo merchant-presented QR string that every
 * Vietnamese banking app reads, with the amount and transfer note pre-filled.
 * Pure; the bank's answer still comes from the simulator (or a future webhook).
 */

export interface VietQrInput {
  /** NAPAS bank BIN, e.g. 970422 = MB Bank. */
  bankBin: string;
  accountNumber: string;
  /** VND, whole number. */
  amount: number;
  /** Transfer note the bank statement will carry (`orderCodeToTransferNote`). */
  note: string;
}

const NAPAS_GUID = 'A000000727';
/** Transfer to an account number (QRIBFTTC would be to a card). */
const SERVICE_TO_ACCOUNT = 'QRIBFTTA';

const field = (id: string, value: string): string => {
  if (value.length > 99) throw new Error(`VietQR field ${id} is too long`);
  return `${id}${String(value.length).padStart(2, '0')}${value}`;
};

/** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF), as EMVCo requires, 4 uppercase hex digits. */
export const crc16Ccitt = (input: string): string => {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= input.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
};

export const buildVietQrPayload = ({ bankBin, accountNumber, amount, note }: VietQrInput): string => {
  const account = accountNumber.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(bankBin)) throw new Error(`Invalid bank BIN: ${bankBin}`);
  if (!/^[0-9A-Za-z]{1,19}$/.test(account)) throw new Error('Invalid bank account number');
  if (!Number.isInteger(amount) || amount <= 0) throw new Error(`Invalid amount: ${amount}`);
  // Banks keep only plain ASCII letters/digits/spaces reliably in the note.
  const cleanNote = note.replace(/[^0-9A-Za-z ]/g, '').slice(0, 25);

  const body =
    field('00', '01') + // payload format indicator
    field('01', '12') + // 12 = dynamic QR (one-time, amount included)
    field(
      '38',
      field('00', NAPAS_GUID) + field('01', field('00', bankBin) + field('01', account)) + field('02', SERVICE_TO_ACCOUNT),
    ) +
    field('53', '704') + // VND
    field('54', String(amount)) +
    field('58', 'VN') +
    (cleanNote ? field('62', field('08', cleanNote)) : '') +
    '6304';
  return body + crc16Ccitt(body);
};
