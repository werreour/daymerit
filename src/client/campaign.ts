import { countView } from '../browser/campaign.js';
import { campaignVisit, tagFromUrl } from '../shared/campaign.js';

export function appVisit() {
  if (typeof location === 'undefined') {
    return;
  }
  const url = new URL(location.href);
  if (url.searchParams.get('from') === 'info') {
    url.searchParams.delete('from');
    history.replaceState(history.state, '', url);
  }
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
