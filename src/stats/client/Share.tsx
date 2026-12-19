import { Panel, DataList } from './controls.styles.js';
import { MeterTrack, Basis, Rank, ShareValue } from './Share.styles.js';
const format = new Intl.NumberFormat('en');
const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 });
export function basis(total: number, unit: string) {
  const singular: Record<string, string> = {
    arrivals: 'arrival',
    'events added': 'event added',
    'rows read': 'row read',
    'rows written': 'row written',
    users: 'user',
    requests: 'request',
    errors: 'error',
  };
  return `100% = ${format.format(total)} ${total === 1 ? (singular[unit] ?? unit) : unit}`;
}

export function share(value: number, total: number) {
  if (!total) {
    return '—';
  }
  return value > 0 && value / total < 0.0005 ? '<0.1%' : percent.format(value / total);
}

export function Meter({ value, total }: { value: number; total: number }) {
  const width = total ? Math.min(100, (100 * value) / total) : 0;
  return (
    <MeterTrack aria-hidden="true">
      <span style={{ width: `${width}%` }} />
    </MeterTrack>
  );
}

type Ranking = {
  title: string;
  rows: { name: string; count: number }[];
  total: number;
  unit: string;
};
export function Sources({ title, rows, total, unit }: Ranking) {
  const remainder = total - rows.reduce((sum, row) => sum + row.count, 0);
  const items = remainder > 0 ? [...rows, { name: 'Remaining', count: remainder }] : rows;
  return (
    <Panel>
      <h2>{title}</h2>
      <Basis>{total ? basis(total, unit) : 'No data yet'}</Basis>
      <DataList>
        {items.map(({ name, count }, index) => (
          <Rank key={index} data-testid="rank">
            <dt>{name}</dt>
            <dd>
              {format.format(count)} <ShareValue>{share(count, total)}</ShareValue>
            </dd>
            <Meter value={count} total={total} />
          </Rank>
        ))}
      </DataList>
    </Panel>
  );
}
