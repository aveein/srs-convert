import { detectImageType } from '../../src/conversion/assets/file-type.js';
import { assertSafeUrl, isPublicAddress, safeDownload } from '../../src/conversion/net/safe-fetch.js';

describe('download safety', () => {
  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
    '224.0.0.1', '::1', '::', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1', '64:ff9b::a00:1', '2002:a00:1::',
  ])('treats %s as not public', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(['8.8.8.8', '93.184.216.34', '2606:4700::1111'])('treats %s as public', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    'http://example.com/a', 'file:///etc/passwd', 'https://u:p@example.com/', 'https://example.com:8443/',
    'https://127.0.0.1/', 'https://[::1]/', 'https://2130706433/', 'nonsense',
  ])('refuses %s', (url) => {
    expect(() => assertSafeUrl(url)).toThrow();
  });

  it('refuses a host name that resolves to a private address', async () => {
    await expect(safeDownload('https://localhost/x', { maxBytes: 10 })).rejects.toMatchObject({
      code: 'DISALLOWED_OPERATION',
      retryable: false,
    });
  });
});

describe('detectImageType', () => {
  it('uses file bytes', () => {
    expect(detectImageType(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]))?.mimeType).toBe('image/png');
    expect(detectImageType(Buffer.from('<?xml version="1.0"?>\n<svg xmlns="x">'))?.extension).toBe('svg');
    expect(detectImageType(Buffer.from('<html><body><svg></svg>'))).toBeUndefined();
  });
});
