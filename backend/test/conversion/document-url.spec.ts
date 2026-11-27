import { parseCodaDocumentUrl } from '../../src/conversion/coda/document-url.js';

describe('parseCodaDocumentUrl', () => {
  it.each([
    ['https://coda.io/d/Document-Name_dAbCDeFGH12', 'AbCDeFGH12'],
    ['https://docs.superhuman.com/d/_dAbCDeFGH', 'AbCDeFGH'],
    ['  https://coda.io/d/My_Name_dAb-D_FGH/Page_suXyz?x=1#r2 ', 'Ab-D_FGH'],
  ])('reads the document ID from %s', (url, id) => {
    expect(parseCodaDocumentUrl(url).documentId).toBe(id);
  });

  it('drops the page path, query and fragment', () => {
    expect(parseCodaDocumentUrl('https://coda.io/d/N_dAbCDeFGH/P_su1?a=b#c').canonicalUrl).toBe(
      'https://coda.io/d/N_dAbCDeFGH',
    );
  });

  it.each([
    '',
    'not a url',
    'http://coda.io/d/N_dAbCDeFGH',
    'https://coda.io.evil.example/d/N_dAbCDeFGH',
    'https://evil.example/d/N_dAbCDeFGH',
    'https://user:pw@coda.io/d/N_dAbCDeFGH',
    'https://coda.io:8443/d/N_dAbCDeFGH',
    'https://coda.io/@someone/page',
    'https://coda.io/d/NoMarker',
    'https://coda.io/d/N_d%2E%2E',
  ])('rejects %j', (url) => {
    expect(() => parseCodaDocumentUrl(url)).toThrow(/Invalid Coda document URL/);
  });
});
