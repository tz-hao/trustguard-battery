// Read back a confirmed write. Retry the GET once, never the original command.
export async function readConfirmed(
  url: '/api/bff/assets' | `/api/bff/battery?code=${string}`,
  signal: AbortSignal,
  onLimit: (seconds: number) => void,
  scope?: string,
) {
  const read = () => fetch(url, {
    method: 'GET', cache: 'no-store', signal,
    headers: { 'x-trustguard-view': 'confirmed', ...(scope && { 'x-tg-receipt-scope': scope }) },
  });
  const first = await read();
  if (first.status !== 429 || signal.aborted) return first;

  // The BFF supplies Retry-After in seconds. The mTLS API limits by minute
  // and may omit it, so wait a full window in that case.
  const requested = Number(first.headers.get('Retry-After'));
  const seconds = Number.isSafeInteger(requested) && requested > 0 ? requested : 60;
  if (seconds > 60) return first;
  onLimit(seconds);
  await new Promise<void>(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, seconds * 1000);
    signal.addEventListener('abort', finish, { once: true });
  });
  signal.throwIfAborted();
  return read();
}
