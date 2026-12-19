import { Heading } from './controls.styles.js';
import {
  ScaleLabels,
  SeriesPlot,
  MetricSwitch,
  MetricChoice,
  SeriesBasis,
  ZoomButton,
  Plot,
  Chart,
  DayButton,
  Axis,
  TrendPanel,
} from './Trend.styles.js';
import { basis, share } from './Share.js';
import { useState } from 'preact/hooks';
import { statsRange, type Period } from '../../shared/stats.js';
import type { CloudflareStats } from '../../shared/cloudflare.js';

const format = new Intl.NumberFormat('en');
const shortDate = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const label = (day: string) => shortDate.format(new Date(day));
type Series = {
  name: string;
  total: number;
  unit: string;
  value: (day: string) => number | undefined;
};
type Props = {
  today: string;
  period: Period;
  series: Series[];
  selected?: string | undefined;
  onSelect?: (day?: string) => void;
};

function exploreDays(event: KeyboardEvent) {
  const target = event.currentTarget;
  if (!(target instanceof HTMLButtonElement) || !['ArrowLeft', 'ArrowRight'].includes(event.key)) {
    return;
  }
  event.preventDefault();
  const next =
    event.key === 'ArrowLeft' ? target.previousElementSibling : target.nextElementSibling;
  if (next instanceof HTMLButtonElement) {
    next.focus();
  }
}

function Scale({ ceiling }: { ceiling: number }) {
  return (
    <ScaleLabels data-testid="scale" aria-hidden="true">
      {[ceiling, ceiling / 2, 0].map((n) => (
        <span key={n}>{n}%</span>
      ))}
    </ScaleLabels>
  );
}

export function Trend({ today, period, series, selected, onSelect }: Props) {
  const [metric, setMetric] = useState(0);
  const [zoom, setZoom] = useState<string>();
  const [hover, setHover] = useState<string>();
  const [pinned, pin] = useState<string>();
  const current = series[metric] ?? series[0];
  if (!current || period === '1') {
    return null;
  }
  const days = statsRange(today).slice(-Number(period));
  const values = days.map(current.value);
  const { total, unit } = current;
  const peak = Math.max(...values.map((value) => value ?? 0));
  const canZoom = peak > 0 && peak * 10 <= total;
  const zoomKey = `${period}-${current.name}`;
  const ceiling = canZoom && zoom === zoomKey ? 10 : 100;
  const fullScale = (total * ceiling) / 100;
  const picked = onSelect ? selected : pinned;
  const active = [hover, picked].find((day) => day && days.includes(day)) ?? today;
  const reading = (day: string) => {
    const value = current.value(day);
    return `${label(day)} · ${value === undefined ? 'No data' : `${format.format(value)} · ${share(value, total)}`}`;
  };
  return (
    <SeriesPlot>
      <Heading>
        <MetricSwitch role="group" aria-label="Daily metric">
          {series.map((item, index) => (
            <MetricChoice
              key={item.name}
              aria-pressed={current === item}
              onClick={() => setMetric(index)}
            >
              {item.name}
            </MetricChoice>
          ))}
        </MetricSwitch>
        <strong aria-live="polite">{reading(active)}</strong>
      </Heading>
      <SeriesBasis>
        <span>{total ? basis(total, unit) : `No ${unit} in this period`}</span>
        {canZoom && (
          <ZoomButton onClick={() => setZoom(ceiling === 100 ? zoomKey : undefined)}>
            {ceiling === 100 ? 'Zoom to 0–10%' : 'Show 0–100%'}
          </ZoomButton>
        )}
      </SeriesBasis>
      <Plot>
        <Scale ceiling={ceiling} />
        <Chart
          data-testid="chart"
          role="group"
          aria-label={current.name}
          aria-description="Use the left and right arrow keys to explore days."
        >
          {days.map((day, i) => {
            const value = values[i];
            return (
              <DayButton
                key={day}
                aria-label={reading(day)}
                aria-pressed={day === picked}
                tabIndex={day === (picked && days.includes(picked) ? picked : today) ? 0 : -1}
                onKeyDown={exploreDays}
                data-active={active === day}
                onPointerEnter={() => setHover(day)}
                onPointerLeave={() => setHover(undefined)}
                onFocus={() => setHover(day)}
                onBlur={() => setHover(undefined)}
                onClick={() => (onSelect ?? pin)(picked === day ? undefined : day)}
              >
                {total > 0 && value !== undefined && value > 0 && (
                  <span style={{ height: `${Math.min(100, (100 * value) / fullScale)}%` }} />
                )}
              </DayButton>
            );
          })}
        </Chart>
        <Axis aria-hidden="true">
          {days
            .filter((_, i) => (period === '7' ? [0, 2, 4, 6] : [0, 7, 14, 21, 29]).includes(i))
            .map((day) => (
              <span key={day}>{label(day)}</span>
            ))}
        </Axis>
      </Plot>
    </SeriesPlot>
  );
}

function seriesFor<T extends { day: string }>(
  name: string,
  total: number | undefined,
  rows: T[] | undefined,
  read: (row: T) => number,
): Series[] {
  if (total === undefined || !rows?.length) {
    return [];
  }
  const values = new Map(rows.map((row) => [row.day, read(row)]));
  return [{ name, total, unit: name.toLowerCase(), value: (day) => values.get(day) }];
}

export function CloudTrend({
  data,
  today,
  period,
}: {
  data: CloudflareStats;
  today: string;
  period: Period;
}) {
  const series = [
    ...seriesFor('Requests', data.worker?.requests, data.worker?.daily, (row) => row.requests),
    ...seriesFor('Errors', data.worker?.errors, data.worker?.daily, (row) => row.errors),
    ...seriesFor('Rows read', data.database?.rowsRead, data.database?.daily, (row) => row.rowsRead),
    ...seriesFor(
      'Rows written',
      data.database?.rowsWritten,
      data.database?.daily,
      (row) => row.rowsWritten,
    ),
  ];
  if (!series.length || period === '1') {
    return null;
  }
  return (
    <TrendPanel data-testid="cloud-trend">
      <h2>Daily Cloudflare metrics</h2>
      <Trend today={today} period={period} series={series} />
    </TrendPanel>
  );
}
