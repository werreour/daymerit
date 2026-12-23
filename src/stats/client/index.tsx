import { InlineMeter, ShareValue, Basis } from './Share.styles.js';
import {
  ReturnButton,
  Scrollable,
  ReportTable,
  PeriodBar,
  PeriodOption,
  Metrics,
  Metric,
  ReportColumns,
  Costs,
  Bar,
  PreviewNotice,
} from './Dashboard.styles.js';
import { Panel, RangeHeading, Heading, Button } from './controls.styles.js';
import { APP_ORIGIN } from '../../browser/site.js';
import { SignIn, authRequest } from './SignIn.js';
import '../../browser/styles/theme/sizes.css';
import '../../browser/styles/theme/scrollbars.css';
import './stats.styles.js';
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
import { Engagement } from './Engagement.js';
import { CloudflarePanel } from './CloudflarePanel.js';

const language = 'en';
const dateFormat = new Intl.DateTimeFormat(language, {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const date = (day: string) => dateFormat.format(new Date(day));
document.title = `${t('title')} · Daymerit`;

function Activity({ data }: { data: ServiceStats }) {
  const [choice, setChoice] = useState<{ day: string; period: Period }>();
  const selected = choice?.period === data.period ? choice.day : undefined;
  const select = (day?: string) => setChoice(day ? { day, period: data.period } : undefined);
  const rows = channelRows(data, selected);
  const additions = rows.reduce((sum, row) => sum + row.additions, 0);
  return (
    <Panel>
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
        {selected && <ReturnButton onClick={() => select(undefined)}>Show period</ReturnButton>}
      </h2>
      <Scrollable>
        <ReportTable>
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
                <th scope="row">{channelName(row.channel)}</th>
                <td>{row.active}</td>
                <td>{row.readers}</td>
                <td>{row.creators}</td>
                <td>
                  <InlineMeter>
                    <Meter value={row.additions} total={additions} />
                    {row.additions} <ShareValue>{share(row.additions, additions)}</ShareValue>
                  </InlineMeter>
                </td>
              </tr>
            ))}
          </tbody>
        </ReportTable>
      </Scrollable>
      <p>
        {t('hint')} The bars show each channel’s share of all events added.
        {data.period !== '1' && ' Select a day above to filter this table only.'}
      </p>
    </Panel>
  );
}

function Campaigns({ data }: { data: ServiceStats }) {
  return (
    <Panel>
      <h2>{t('links')}</h2>
      {!data.campaigns.length ? (
        <p>{t('empty')}</p>
      ) : (
        <Scrollable>
          <ReportTable>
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
          </ReportTable>
        </Scrollable>
      )}
    </Panel>
  );
}

function Dashboard({ data, pending }: { data: ServiceStats; pending?: Period | undefined }) {
  const start = periodStart(data.today, data.period);
  return (
    <>
      <PeriodBar data-testid="period" aria-busy={!!pending}>
        <div role="group" aria-label="Reporting period">
          {periodSchema.options.map((value) => (
            <PeriodOption
              key={value}
              aria-pressed={(pending ?? data.period) === value}
              onClick={() => void refresh(value)}
            >
              {periodLabel[value]}
            </PeriodOption>
          ))}
        </div>
        <span>
          {start !== data.today && `${date(start)} – `}
          {date(data.today)} · UTC
        </span>
      </PeriodBar>
      <Metrics data-testid="metrics">
        <Metric as="div">
          {t('accounts')}
          <b>{data.accounts}</b>
        </Metric>
        <Metric as="div">
          {t('services')}
          <b>{data.services}</b>
        </Metric>
        <Metric as="div">
          {t('active')} · {periodLabel[data.period]}
          <b>{data.active}</b>
        </Metric>
      </Metrics>
      <Activity data={data} />
      <RangeHeading>Campaigns and AI · {periodLabel[data.period]}</RangeHeading>
      <ReportColumns>
        <Campaigns data={data} />
        <Panel>
          <h2>
            {t('top')} · {periodLabel[data.period]}
          </h2>
          {data.totalUsd > 0 && <Basis>100% = {formatUsd(data.totalUsd)} across all users</Basis>}
          {data.topUsd.length ? (
            <Costs>
              {data.topUsd.map((usd, i) => (
                <li key={i}>
                  {formatUsd(usd)}
                  <ShareValue>{share(usd, data.totalUsd)}</ShareValue>
                  <Meter value={usd} total={data.totalUsd} />
                </li>
              ))}
            </Costs>
          ) : (
            <p>{t('empty')}</p>
          )}
        </Panel>
      </ReportColumns>
      <Engagement campaigns={data.campaigns} />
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
let signingIn = false;
let signingOut = false;
function show(state: 'loading' | 'login' | 'retry' | 'setup' | ServiceStats, pending?: Period) {
  signingIn = state === 'login';
  displayed = typeof state === 'object' ? state : undefined;
  render(
    <>
      <Bar as="header">
        <a href={APP_ORIGIN}>
          <img src="/favicon.svg" height="32" width="32" alt="" />
          Daymerit
        </a>
        <Heading>
          {typeof state === 'object' && <Button onClick={() => void signOut()}>Sign out</Button>}
          <Button onClick={() => void refresh()} disabled={state === 'loading'}>
            {state === 'retry' ? t('retry') : t('refresh')}
          </Button>
        </Heading>
      </Bar>
      <h1>{t('title')}</h1>
      {location.hostname === '127.0.0.1' && typeof state === 'object' && (
        <PreviewNotice>
          {preview === 'sample'
            ? 'Local preview · Sample data'
            : 'Local D1 · Product data from this device'}
        </PreviewNotice>
      )}
      {typeof state === 'object' ? (
        <Dashboard data={state} pending={pending} />
      ) : state === 'setup' ? (
        <p role="status">
          First, <a href={APP_ORIGIN}>open the preview app</a>, sign in with Telegram and accept the
          terms. Then return here and select Refresh.
        </p>
      ) : state === 'login' ? (
        <SignIn onSuccess={signedIn} onCancel={() => void signOut()} />
      ) : (
        <p role="status">{t(state)}</p>
      )}
    </>,
    root,
  );
}
let current: AbortController | undefined;
const initialPeriod = periodSchema.safeParse(new URL(location.href).searchParams.get('days'));
let period: Period = initialPeriod.success ? initialPeriod.data : '30';
function signedIn() {
  if (document.hidden) {
    clear();
    return;
  }
  void refresh();
}

async function signOut() {
  signingOut = true;
  clear();
  try {
    await authRequest('logout', {});
    show('login');
  } catch {
    show('retry');
  } finally {
    signingOut = false;
  }
}
async function refresh(next?: Period) {
  // A tab can regain visibility before the server has finished signing us out.
  if (signingOut) {
    return;
  }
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
      : response.status === 409
        ? 'setup'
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
  // Telegram approval takes the user to a different tab or app. Keep the
  // form and poll alive, but always clear a backgrounded report.
  if (signingIn) {
    return;
  }
  if (document.hidden) {
    clear();
  } else {
    void refresh();
  }
});
void refresh();
