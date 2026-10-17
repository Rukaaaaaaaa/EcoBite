import { buildVietQrPayload, crc16Ccitt } from './vietqr.js';

describe('VietQR payload', () => {
  it('uses CRC-16/CCITT-FALSE', () => {
    expect(crc16Ccitt('123456789')).toBe('29B1');
  });

  it('encodes bank, account, amount and note as a dynamic NAPAS 247 QR', () => {
    const payload = buildVietQrPayload({ bankBin: '970422', accountNumber: '0813 910 265', amount: 76000, note: 'EB2409017' });
    expect(payload).toBe(
      '000201010212' +
        '38540010A00000072701240006970422011008139102650208QRIBFTTA' +
        '5303704' +
        '540576000' +
        '5802VN' +
        '62130809EB2409017' +
        '6304' +
        crc16Ccitt(payload.slice(0, -4)),
    );
    expect(payload).toMatch(/6304[0-9A-F]{4}$/);
  });

  it('drops characters banks do not keep from the note', () => {
    const payload = buildVietQrPayload({ bankBin: '970422', accountNumber: '0813910265', amount: 1000, note: 'EB-24/09' });
    expect(payload).toContain('62100806EB2409');
  });

  it('rejects an invalid bank, account or amount', () => {
    const ok = { bankBin: '970422', accountNumber: '0813910265', amount: 1000, note: 'X' };
    expect(() => buildVietQrPayload({ ...ok, bankBin: 'MB' })).toThrow('Invalid bank BIN');
    expect(() => buildVietQrPayload({ ...ok, accountNumber: '' })).toThrow('Invalid bank account number');
    expect(() => buildVietQrPayload({ ...ok, amount: 0 })).toThrow('Invalid amount');
    expect(() => buildVietQrPayload({ ...ok, amount: 10.5 })).toThrow('Invalid amount');
  });
});
