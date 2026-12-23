import type { BrowserStep, CampaignVisit } from '../shared/campaign.js';

function send(metric: CampaignVisit & { landing?: true; steps?: BrowserStep[] }) {
  void fetch('/api/visit', {
    method: 'POST',
    credentials: 'omit',
    keepalive: true,
    referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(metric),
  }).catch(() => undefined);
}

export function countView(tag: string, landing?: true) {
  const receipt = { tag, visit: crypto.randomUUID() };
  send(landing ? { ...receipt, landing } : receipt);
  return receipt;
}

// Send the cumulative set on each change so later batches can repair lost
// updates. Never store a history or persist anything across page loads.
export function campaignProgress(receipt: CampaignVisit) {
  const seen = new Set<BrowserStep>();
  let sent = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (seen.size > sent) {
      sent = seen.size;
      send({ ...receipt, steps: [...seen] });
    }
  }
  function mark(step: BrowserStep) {
    if (!seen.has(step)) {
      seen.add(step);
      timer ??= setTimeout(flush, 500);
    }
  }
  return { mark, flush };
}
