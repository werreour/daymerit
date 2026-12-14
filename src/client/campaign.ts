import { campaignVisit, tagFromUrl } from '../shared/campaign.js';

function countView(tag: string) {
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

export function landingVisit() {
  const tag = tagFromUrl(new URL(location.href));
  if (!tag) {
    return;
  }
  const { visit } = countView(tag);
  for (const link of document.querySelectorAll<HTMLAnchorElement>(
    'a[href="/"],a[href="/connections"],a[href="/rubric"]',
  )) {
    const url = new URL(link.href);
    url.searchParams.set('utm', tag);
    url.searchParams.set('visit', visit);
    link.href = url.href;
  }
}

export function appVisit() {
  if (typeof location === 'undefined') {
    return;
  }
  const url = new URL(location.href);
  const tag = tagFromUrl(url);
  if (!tag) {
    return;
  }
  const parsed = campaignVisit.safeParse({ tag, visit: url.searchParams.get('visit') });
  if (!parsed.success) {
    return countView(tag);
  }
  // The handoff is complete. A copied app URL must not carry the original receipt.
  url.searchParams.delete('visit');
  url.searchParams.delete('utm');
  history.replaceState(history.state, '', url);
  return parsed.data;
}
