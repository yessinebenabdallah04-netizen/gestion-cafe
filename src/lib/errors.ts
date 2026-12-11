/**
 * Shared error helpers. supabase-js reports a failed request (no network,
 * server unreachable) as a TypeError or as an error whose message contains the
 * browser / React Native fetch failure text.
 */
type ErrorShape = { message?: unknown; name?: unknown };

export function isNetworkError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { message, name } = error as ErrorShape;
  const text = typeof message === 'string' ? message.toLowerCase() : '';
  return (
    name === 'TypeError' ||
    name === 'AbortError' ||
    text.includes('failed to fetch') ||
    text.includes('network request failed') ||
    text.includes('networkerror') ||
    text.includes('load failed')
  );
}
