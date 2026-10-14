import { decideMatched, extractTransferNote, isSepayAuthorized } from './sepay.js';

describe('SePay webhook rules', () => {
  it('reads the transfer note from SePay code first, then from the content', () => {
    expect(extractTransferNote({ code: 'EB2409017', content: 'EB2409099' })).toBe('EB2409017');
    expect(extractTransferNote({ code: null, content: 'MBVCB.123.eb2409017 chuyen tien.CT tu 0123' })).toBe('EB2409017');
    expect(extractTransferNote({ content: 'Thanh toan EB-2409-017' })).toBe('EB2409017');
    expect(extractTransferNote({ content: 'EB2409017 0912345678' })).toBe('EB2409017');
    expect(extractTransferNote({ content: 'EB24091234-FT26' })).toBe('EB24091234');
  });

  it('finds no note in unrelated transfers', () => {
    expect(extractTransferNote({ code: null, content: 'chuyen tien an trua' })).toBeNull();
    expect(extractTransferNote({ content: 'EB2409' })).toBeNull();
    expect(extractTransferNote({})).toBeNull();
  });

  it('pays when the amount covers the order total', () => {
    expect(decideMatched(90000, 90000)).toBe('paid');
    expect(decideMatched(100000, 90000)).toBe('paid');
    expect(decideMatched(89999, 90000)).toBe('underpaid');
  });

  it('accepts only "Apikey <key>"', () => {
    expect(isSepayAuthorized('Apikey secret-key', 'secret-key')).toBe(true);
    expect(isSepayAuthorized('apikey   secret-key', 'secret-key')).toBe(true);
    expect(isSepayAuthorized('Bearer secret-key', 'secret-key')).toBe(false);
    expect(isSepayAuthorized('Apikey wrong', 'secret-key')).toBe(false);
    expect(isSepayAuthorized(undefined, 'secret-key')).toBe(false);
    expect(isSepayAuthorized('Apikey ', '')).toBe(false);
  });
});
