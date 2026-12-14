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
    <span aria-hidden="true" class="meter">
      <span style={{ width: `${width}%` }} />
    </span>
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
    <section>
      <h2>{title}</h2>
      <p class="basis">{total ? basis(total, unit) : 'No data yet'}</p>
      <dl>
        {items.map(({ name, count }, index) => (
          <div key={index} class="rank">
            <dt>{name}</dt>
            <dd>
              {format.format(count)} <span class="share">{share(count, total)}</span>
            </dd>
            <Meter value={count} total={total} />
          </div>
        ))}
      </dl>
    </section>
  );
}
