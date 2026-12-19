export function countView(tag: string) {
  const visit = crypto.randomUUID();
  void fetch('/api/visit', {
    method: 'POST',
    credentials: 'omit',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tag, visit }),
  }).catch(() => undefined);
  return { tag, visit };
}
