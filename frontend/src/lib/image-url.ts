/**
 * Applies responsive Cloudinary delivery parameters (`f_auto,q_auto,w_<width>,c_limit`)
 * for faster thumbnail and preview rendering while leaving non-Cloudinary URLs untouched.
 */
export function optimizeImageUrl(
  url: string | null | undefined,
  width = 640,
): string {
  if (!url) return '';
  const trimmed = String(url).trim();
  if (!trimmed.startsWith('https://res.cloudinary.com/')) {
    return trimmed;
  }
  const marker = '/image/upload/';
  const idx = trimmed.indexOf(marker);
  if (idx === -1) return trimmed;
  const after = trimmed.slice(idx + marker.length);
  // Avoid duplicating transforms if already present
  if (/^(f_|q_|w_|c_|dpr_)/.test(after)) {
    return trimmed;
  }
  return `${trimmed.slice(0, idx + marker.length)}f_auto,q_auto,w_${width},c_limit/${after}`;
}
