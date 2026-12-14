import { CloudTrend } from './Trend.js';
import { useEffect, useState } from 'preact/hooks';
import { cloudflareStats, type CloudflareStats } from '../../shared/cloudflare.js';
import { periodLabel, type Period } from '../../shared/stats.js';

const format = new Intl.NumberFormat('en');
type Range = { period: Period; today: string };
function Failure({ message }: { message: string }) {
  return (
    <section class="analytics-error" role="alert">
      <h2>Cloudflare Analytics unavailable</h2>
      <p>{message}</p>
    </section>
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
    <div class="cloud-grid">
      <section>
        <h2>Worker</h2>
        {worker ? (
          <dl>
            <div>
              <dt>Requests</dt>
              <dd>{format.format(worker.requests)}</dd>
            </div>
            <div>
              <dt>Errors</dt>
              <dd>{format.format(worker.errors)}</dd>
            </div>
            <div>
              <dt>Error rate</dt>
              <dd>
                {worker.requests ? `${((100 * worker.errors) / worker.requests).toFixed(2)}%` : '—'}
              </dd>
            </div>
          </dl>
        ) : (
          <p>Worker metrics unavailable</p>
        )}
      </section>
      <section>
        <h2>D1 database</h2>
        {database ? (
          <dl>
            <div>
              <dt>Peak size</dt>
              <dd>
                {database.peakBytes === null
                  ? '—'
                  : `${format.format(database.peakBytes / 1048576)} MiB`}
              </dd>
            </div>
            <div>
              <dt>Rows read</dt>
              <dd>{format.format(database.rowsRead)}</dd>
            </div>
            <div>
              <dt>Rows written</dt>
              <dd>{format.format(database.rowsWritten)}</dd>
            </div>
            <div>
              <dt>Read queries</dt>
              <dd>{format.format(database.readQueries)}</dd>
            </div>
            <div>
              <dt>Write queries</dt>
              <dd>{format.format(database.writeQueries)}</dd>
            </div>
          </dl>
        ) : (
          <p>D1 metrics unavailable</p>
        )}
      </section>
    </div>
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
      <h2 class="range" aria-busy={displayed !== period}>
        Cloudflare · {periodLabel[displayed]}
      </h2>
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
