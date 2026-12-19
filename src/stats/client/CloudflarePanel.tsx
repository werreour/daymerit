import { Panel, DataList, RangeHeading } from './controls.styles.js';
import { AnalyticsFailure, OperationsGrid, Reading } from './CloudflarePanel.styles.js';
import { CloudTrend } from './Trend.js';
import { useEffect, useState } from 'preact/hooks';
import { cloudflareStats, type CloudflareStats } from '../../shared/cloudflare.js';
import { periodLabel, type Period } from '../../shared/stats.js';

const format = new Intl.NumberFormat('en');
type Range = { period: Period; today: string };
function Failure({ message }: { message: string }) {
  return (
    <AnalyticsFailure role="alert">
      <h2>Cloudflare Analytics unavailable</h2>
      <p>{message}</p>
    </AnalyticsFailure>
  );
}

function Details({ data, today, period }: Range & { data: CloudflareStats }) {
  if (!data.configured) {
    return (
      <Failure message="Missing API token or project settings. Check the server configuration." />
    );
  }
  const failed = [!data.worker && 'Worker', !data.database && 'D1'].filter(Boolean);
  return (
    <>
      {failed.length > 0 && (
        <Failure
          message={`Could not load ${failed.join(', ')}. Check the token permissions or try again.`}
        />
      )}
      <CloudTrend data={data} today={today} period={period} />
      {(data.worker || data.database) && <Operations data={data} />}
    </>
  );
}
function Operations({ data }: { data: CloudflareStats }) {
  const { worker, database } = data;
  return (
    <OperationsGrid>
      <Panel>
        <h2>Worker</h2>
        {worker ? (
          <DataList>
            <Reading>
              <dt>Requests</dt>
              <dd>{format.format(worker.requests)}</dd>
            </Reading>
            <Reading>
              <dt>Errors</dt>
              <dd>{format.format(worker.errors)}</dd>
            </Reading>
            <Reading>
              <dt>Error rate</dt>
              <dd>
                {worker.requests ? `${((100 * worker.errors) / worker.requests).toFixed(2)}%` : '—'}
              </dd>
            </Reading>
          </DataList>
        ) : (
          <p>Worker metrics unavailable</p>
        )}
      </Panel>
      <Panel>
        <h2>D1 database</h2>
        {database ? (
          <DataList>
            <Reading>
              <dt>Peak size</dt>
              <dd>
                {database.peakBytes === null
                  ? '—'
                  : `${format.format(database.peakBytes / 1048576)} MiB`}
              </dd>
            </Reading>
            <Reading>
              <dt>Rows read</dt>
              <dd>{format.format(database.rowsRead)}</dd>
            </Reading>
            <Reading>
              <dt>Rows written</dt>
              <dd>{format.format(database.rowsWritten)}</dd>
            </Reading>
            <Reading>
              <dt>Read queries</dt>
              <dd>{format.format(database.readQueries)}</dd>
            </Reading>
            <Reading>
              <dt>Write queries</dt>
              <dd>{format.format(database.writeQueries)}</dd>
            </Reading>
          </DataList>
        ) : (
          <p>D1 metrics unavailable</p>
        )}
      </Panel>
    </OperationsGrid>
  );
}

export function CloudflarePanel({ period, today }: Range) {
  const [data, setData] = useState<
    { stats: CloudflareStats; period: Period; today: string } | 'loading' | 'error'
  >('loading');
  useEffect(() => {
    const request = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/stats/cloudflare?days=${period}`, {
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
          cache: 'no-store',
        });
        if (!response.ok) {
          throw Error('Cloudflare unavailable');
        }
        const stats = cloudflareStats.parse(await response.json());
        if (!request.signal.aborted) {
          setData({ stats, period, today });
        }
      } catch {
        if (!request.signal.aborted) {
          setData('error');
        }
      }
    }
    void load();
    return () => request.abort();
  }, [period, today]);
  const displayed = typeof data === 'string' ? period : data.period;
  return (
    <>
      <RangeHeading aria-busy={displayed !== period}>
        Cloudflare · {periodLabel[displayed]}
      </RangeHeading>
      {typeof data === 'string' ? (
        data === 'loading' ? (
          <p role="status">Loading Cloudflare…</p>
        ) : (
          <Failure message="The report request failed. Refresh to try again." />
        )
      ) : (
        <Details data={data.stats} period={data.period} today={data.today} />
      )}
    </>
  );
}
