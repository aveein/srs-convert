import type { CodaDocumentReference } from '../../contracts/coda.js';
import { CodaError } from './errors.js';

const ALLOWED_HOSTS = new Set(['coda.io', 'docs.superhuman.com']);
const DOCUMENT_ID = /^[A-Za-z0-9_-]{4,64}$/;

function invalid(reason: string): CodaError {
  return new CodaError('INVALID_URL', `Invalid Coda document URL: ${reason}`);
}

/**
 * Accepts https://coda.io/d/Name_dID and the docs.superhuman.com equivalent,
 * with an optional page path. The ID is taken after the last "_d". A name or ID
 * containing "_d" makes that ambiguous, so the gateway confirms the link with
 * Coda when the parsed ID is not found.
 */
export function parseCodaDocumentUrl(input: string): CodaDocumentReference {
  const text = input.trim();
  if (text.length === 0 || text.length > 2048) {
    throw invalid('it is empty or too long.');
  }

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw invalid('it is not a URL.');
  }

  if (url.protocol !== 'https:') {
    throw invalid('it must use https.');
  }
  if (url.username || url.password || url.port) {
    throw invalid('credentials and custom ports are not allowed.');
  }
  if (!ALLOWED_HOSTS.has(url.hostname)) {
    throw invalid('the host must be coda.io or docs.superhuman.com.');
  }

  const [root, slug] = url.pathname.split('/').filter(Boolean);
  const marker = slug?.lastIndexOf('_d') ?? -1;
  if (root !== 'd' || !slug || marker < 0) {
    throw invalid('expected the form /d/Document-Name_dXXXXXXXXXX.');
  }

  const documentId = slug.slice(marker + 2);
  if (!DOCUMENT_ID.test(documentId)) {
    throw invalid('the document ID is not valid.');
  }

  // Page path, query and fragment are dropped.
  return { documentId, canonicalUrl: `${url.origin}/d/${slug}` };
}
