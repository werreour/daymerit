import './stats.css';
import { Meter, share, Sources } from './Share.js';
import { Trend } from './Trend.js';
import { render } from 'preact';
import { useState } from 'preact/hooks';
import {
  channelRows,
  periodLabel,
  periodSchema,
  periodStart,
  type Period,
  channelName,
  formatUsd,
  serviceStats,
  type ServiceStats,
} from '../../shared/stats.js';
import { statsText as t } from '../../shared/stats-copy.js';
import { CloudflarePanel } from './CloudflarePanel.js';

const language = 'en';
const dateFormat = new Intl.DateTimeFormat(language, {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const date = (day: string) => dateFormat.format(new Date(day));
document.documentElement.lang = language;
document.title = `${t('title')} · Daymerit`;

function Activity({ data }: { data: ServiceStats }) {
  const [choice, setChoice] = useState<{ day: string; period: Period }>();
  const selected = choice?.period === data.period ? choice.day : undefined;
  const select = (day?: string) => setChoice(day ? { day, period: data.period } : undefined);
  const rows = channelRows(data, selected);
  const additions = rows.reduce((sum, row) => sum + row.additions, 0);
  return (
    <section>
      {data.period !== '1' && (
        <>
          <h2>Daily activity</h2>
          <Trend
            today={data.today}
            period={data.period}
            selected={selected}
            onSelect={select}
            series={[
              {
                name: t('trend'),
                total: data.accounts,
                unit: 'users',
                value: (day) => data.days.find((item) => item.day === day)?.active ?? 0,
              },
              {
                name: t('additions'),
                total: data.totals.reduce((sum, row) => sum + row.additions, 0),
                unit: 'events added',
                value: (day) => channelRows(data, day).reduce((sum, row) => sum + row.additions, 0),
              },
            ]}
          />
        </>
      )}
      <h2>
        {t('channels')} · {selected ? date(selected) : periodLabel[data.period]}
        {selected && (
          <button class="return" onClick={() => select(undefined)}>
            Show period
          </button>
        )}
      </h2>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              {(['channel', 'active', 'readers', 'creators', 'additions'] as const).map((key) => (
                <th key={key}>{t(key)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.channel}>
                <th scope="row">{channelName(row.channel, t('web'))}</th>
                <td>{row.active}</td>
                <td>{row.readers}</td>
                <td>{row.creators}</td>
                <td>
                  <div class="inline-meter">
                    <Meter value={row.additions} total={additions} />
                    {row.additions} <span class="share">{share(row.additions, additions)}</span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        {t('hint')} The bars show each channel’s share of all events added.
        {data.period !== '1' && ' Select a day above to filter this table only.'}
      </p>
    </section>
  );
}

function Campaigns({ data }: { data: ServiceStats }) {
  return (
    <section>
      <h2>{t('links')}</h2>
      {!data.campaigns.length ? (
        <p>{t('empty')}</p>
      ) : (
        <div class="scroll">
          <table>
            <thead>
              <tr>
                <th>{t('tag')}</th>
                <th>{t('views')}</th>
                <th>{t('signups')}</th>
                <th>{t('conversion')}</th>
              </tr>
            </thead>
            <tbody>
              {data.campaigns.map((row) => (
                <tr key={row.tag}>
                  <th scope="row">{row.tag}</th>
                  <td>{row.views}</td>
                  <td>{row.signups}</td>
                  <td>
                    {share(row.signups, row.views)}
                    <Meter value={row.signups} total={row.views} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p>
        <code>{location.origin}/landing?utm=insta</code>
      </p>
    </section>
  );
}

function Dashboard({ data, pending }: { data: ServiceStats; pending?: Period | undefined }) {
  const start = periodStart(data.today, data.period);
  return (
    <>
      <div class="heading period" aria-busy={!!pending}>
        <div role="group" aria-label="Reporting period">
          {periodSchema.options.map((value) => (
            <button
              key={value}
              aria-pressed={(pending ?? data.period) === value}
              onClick={() => void refresh(value)}
            >
              {periodLabel[value]}
            </button>
          ))}
        </div>
        <span>
          {start !== data.today && `${date(start)} – `}
          {date(data.today)} · UTC
        </span>
      </div>
      <div class="metrics">
        <div>
          {t('accounts')}
          <b>{data.accounts}</b>
        </div>
        <div>
          {t('services')}
          <b>{data.services}</b>
        </div>
        <div>
          {t('active')} · {periodLabel[data.period]}
          <b>{data.active}</b>
        </div>
      </div>
      <Activity data={data} />
      <h2 class="range">Campaigns and AI · {periodLabel[data.period]}</h2>
      <div class="lower">
        <Campaigns data={data} />
        <section>
          <h2>
            {t('top')} · {periodLabel[data.period]}
          </h2>
          {data.totalUsd > 0 && (
            <p class="basis">100% = {formatUsd(data.totalUsd)} across all users</p>
          )}
          {data.topUsd.length ? (
            <ol>
              {data.topUsd.map((usd, i) => (
                <li key={i}>
                  {formatUsd(usd)}
                  <span class="share">{share(usd, data.totalUsd)}</span>
                  <Meter value={usd} total={data.totalUsd} />
                </li>
              ))}
            </ol>
          ) : (
            <p>{t('empty')}</p>
          )}
        </section>
      </div>
      <Sources
        title={`Landing and app referrers · ${periodLabel[data.period]}`}
        rows={data.referrers.sources}
        total={data.referrers.total}
        unit="arrivals"
      />
      <CloudflarePanel period={data.period} today={data.today} />
    </>
  );
}

const root = document.getElementById('stats')!;
let preview: string | null = null;
let displayed: ServiceStats | undefined;
function show(state: 'loading' | 'login' | 'retry' | ServiceStats, pending?: Period) {
  displayed = typeof state === 'object' ? state : undefined;
  render(
    <>
      <header>
        <a href="/">
          <img src="/favicon.svg" height="32" width="32" alt="" />
          Daymerit
        </a>
        <button onClick={() => void refresh()} disabled={state === 'loading'}>
          {state === 'retry' ? t('retry') : t('refresh')}
        </button>
      </header>
      <h1>{t('title')}</h1>
      {location.hostname === '127.0.0.1' && (
        <p class="note">
          {preview === 'sample'
            ? 'Local preview · Sample data'
            : 'Local D1 · Product data from this device'}
        </p>
      )}
      {typeof state === 'object' ? (
        <Dashboard data={state} pending={pending} />
      ) : (
        <p role="status">
          {state === 'login' ? (
            <a href="/" target="_blank" rel="noopener">
              {t('login')}
            </a>
          ) : (
            t(state)
          )}
        </p>
      )}
    </>,
    root,
  );
}
let current: AbortController | undefined;
const initialPeriod = periodSchema.safeParse(new URL(location.href).searchParams.get('days'));
let period: Period = initialPeriod.success ? initialPeriod.data : '30';
async function refresh(next?: Period) {
  const value = next ?? period;
  period = value;
  const url = new URL(location.href);
  url.searchParams.set('days', value);
  history.replaceState(null, '', url);
  current?.abort();
  const request = new AbortController();
  current = request;
  if (displayed && next) {
    show(displayed, value);
  } else {
    show('loading');
  }
  try {
    const response = await fetch(`/api/stats?days=${value}`, {
      cache: 'no-store',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(15000)]),
    });
    const state = response.ok
      ? serviceStats.parse(await response.json())
      : [401, 403, 404].includes(response.status)
        ? 'login'
        : 'retry';
    if (!request.signal.aborted) {
      preview = response.headers.get('X-Daymerit-Preview');
      show(state);
    }
  } catch {
    if (!request.signal.aborted) {
      show('retry');
    }
  }
}
function clear() {
  current?.abort();
  show('loading');
}
window.addEventListener('pagehide', clear);
window.addEventListener('pageshow', (event) => {
  if (event.persisted) {
    void refresh();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clear();
  } else {
    void refresh();
  }
});
void refresh();
