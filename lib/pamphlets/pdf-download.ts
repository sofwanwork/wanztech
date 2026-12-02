/**
 * Safe, CSP-compliant PDF download helpers for the E-Pamphlet / 3D Flipbook viewer.
 * Handles Supabase Storage PDFs (clean blob download with sanitized filename + ?download fallback)
 * and external third-party PDF links (direct tab/download without violating strict connect-src CSP).
 */

export interface DownloadPamphletPdfOptions {
  url?: string | null;
  title?: string | null;
  slug?: string | null;
}

export interface DownloadPamphletPdfResult {
  ok: boolean;
  method: 'blob' | 'fallback' | 'external' | 'none';
  filename?: string;
}

const MAX_FILENAME_BASE_LENGTH = 80;

function stripControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    out += code < 32 || code === 127 ? ' ' : input[i];
  }
  return out;
}

/**
 * Validates and normalizes a pamphlet PDF URL.
 * Allows http(s) URLs and safe same-origin relative paths (e.g. "/files/book.pdf"),
 * while rejecting javascript:, data:, protocol-relative //, and malformed URLs.
 */
export function sanitizePdfDownloadUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Allow safe same-origin relative paths (reject protocol-relative "//evil.com")
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) return null;
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Builds a clean, cross-OS safe `.pdf` filename from the pamphlet title or slug.
 */
export function buildPamphletPdfFilename(
  title?: string | null,
  slug?: string | null
): string {
  const candidates = [title, slug, 'program-book'];

  for (const raw of candidates) {
    if (!raw || typeof raw !== 'string') continue;
    const cleaned = stripControlChars(raw)
      .trim()
      .replace(/\.pdf$/i, '')
      .replace(/[<>:"/\\|?*]/g, ' ')
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[.-]+|[.-]+$/g, '')
      .slice(0, MAX_FILENAME_BASE_LENGTH)
      .replace(/^[.-]+|[.-]+$/g, '');

    if (cleaned) {
      return `${cleaned}.pdf`;
    }
  }

  return 'program-book.pdf';
}

/**
 * Checks whether a sanitized URL points to an HTTPS Supabase Storage object.
 */
export function isSupabaseStorageUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    const isSupabaseHost =
      host.endsWith('.supabase.co') || host.endsWith('.supabase.in');
    return isSupabaseHost && parsed.pathname.includes('/storage/v1/object/');
  } catch {
    return false;
  }
}

/**
 * Determines whether the browser can safely `fetch()` the PDF directly without
 * violating KlikForm's strict `connect-src` CSP ('self', *.supabase.co, *.supabase.in).
 */
export function canDirectFetchPdf(url: string, currentOrigin?: string): boolean {
  if (url.startsWith('/')) {
    return !url.startsWith('//');
  }

  if (isSupabaseStorageUrl(url)) {
    return true;
  }

  if (currentOrigin) {
    try {
      return new URL(url).origin === new URL(currentOrigin).origin;
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Appends Supabase Storage's native `?download=<filename>` query parameter so Supabase
 * responds with `Content-Disposition: attachment; filename="..."` when opened directly.
 */
export function buildSupabaseForcedDownloadUrl(url: string, filename: string): string {
  if (!isSupabaseStorageUrl(url)) return url;
  try {
    const parsed = new URL(url);
    parsed.searchParams.set('download', filename);
    return parsed.toString();
  } catch {
    return url;
  }
}

function triggerAnchorDownload(
  href: string,
  filename: string,
  openInNewTab: boolean
): void {
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = filename;
  if (openInNewTab) {
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
  }
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

/**
 * Downloads the pamphlet's original PDF cleanly in the browser:
 * - Same-origin & Supabase Storage URLs: fetches as Blob and triggers a direct file download
 *   with a clean filename (falling back to Supabase `?download=<filename>` if fetch fails).
 * - External third-party URLs (e.g. Google Drive): opens via safe anchor without triggering
 *   a `connect-src` CSP violation.
 */
export async function downloadPamphletPdf({
  url,
  title,
  slug,
}: DownloadPamphletPdfOptions): Promise<DownloadPamphletPdfResult> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { ok: false, method: 'none' };
  }

  const safeUrl = sanitizePdfDownloadUrl(url);
  if (!safeUrl) {
    return { ok: false, method: 'none' };
  }

  const filename = buildPamphletPdfFilename(title, slug);

  if (canDirectFetchPdf(safeUrl, window.location.origin)) {
    try {
      const response = await fetch(safeUrl, { mode: 'cors' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) {
        throw new Error('Unexpected HTML response instead of PDF');
      }
      const blob = await response.blob();
      if (blob.size <= 0) {
        throw new Error('Empty PDF response');
      }

      const objectUrl = URL.createObjectURL(blob);
      triggerAnchorDownload(objectUrl, filename, false);
      // Delay revocation so Safari / mobile browsers finish saving the blob stream
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);

      return { ok: true, method: 'blob', filename };
    } catch {
      const fallbackUrl = buildSupabaseForcedDownloadUrl(safeUrl, filename);
      triggerAnchorDownload(fallbackUrl, filename, true);
      return { ok: true, method: 'fallback', filename };
    }
  }

  triggerAnchorDownload(safeUrl, filename, true);
  return { ok: true, method: 'external', filename };
}
