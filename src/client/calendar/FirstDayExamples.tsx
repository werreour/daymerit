import { useLayoutEffect, useRef } from 'preact/hooks';
import { t } from '../i18n/register.js';
import * as styles from './FirstDaySpotlight.styles.js';
import type { Activity } from '../api/calendar.js';
import { ConnectionList } from '../settings/ConnectionList.js';
import { icon } from '../ui/controls.styles.js';
import { bounds, iso, shift, weekStart, type Route } from './model.js';
import { JournalPanel, PeriodPanel } from './PeriodViews.js';
import { RubricPanel } from './RubricPanel.js';
import { panelTitle } from './SidePanel.styles.js';

const labels = {
  month: 'Month',
  week: 'Week',
  day: 'Day',
  rubric: 'Scoring guide',
  connections: 'Connections',
};

export type TourExample = keyof typeof labels;

export function ExampleButtons({
  examples,
  inGuide = false,
  onSelect,
  buttonClass,
}: {
  examples: readonly TourExample[];
  inGuide?: boolean;
  onSelect: (example: TourExample) => void;
  buttonClass: string;
}) {
  return (
    <>
      {examples.map((example) => (
        <button
          key={example}
          id={inGuide ? `first-day-preview-${example}` : `tour-preview-${example}`}
          type="button"
          class={buttonClass}
          onClick={() => onSelect(example)}
        >
          {t(labels[example])}
        </button>
      ))}
    </>
  );
}

const walk = { time: '18:30', title: '30-minute walk', points: 5 };
const focus = { time: '10:00', title: 'Focused work', points: 10 };
const read = { time: '21:15', title: 'Read two chapters', points: 4 };
const gym = { time: '16:00', title: 'Strength training', points: 8 };
const run = { time: '07:30', title: 'Morning run', points: 6 };

// June starts on Monday. The week and month share the same entries and totals.
const june = [
  [walk, focus, read],
  [gym, focus],
  [walk, focus],
  [gym, focus, read],
  [run, focus],
  [gym, walk, read],
  [walk, run, gym],
  [focus, read],
  [gym, walk],
  [focus, walk, run],
  [focus, read],
  [walk, gym, read],
  [run, gym],
  [walk, focus],
  [gym, focus],
  [run, focus],
  [walk, read],
  [gym, focus, walk],
  [focus, walk],
  [run, read],
  [walk, gym, read],
  [walk, focus],
  [gym, focus, read],
  [run, focus],
  [walk, read],
  [focus, walk, read],
  [run, gym],
  [walk, gym],
  [walk, focus, read],
  [run, walk],
];

export function exampleCalendar(example: TourExample) {
  const first = new Date('2026-06-01T00:00:00Z');
  // Use the first full week in the sample month, even on Sunday-first calendars.
  const anchor =
    example === 'day' ? shift(first, 9) : example === 'week' ? weekStart(shift(first, 6)) : first;
  const view = example === 'week' ? 'week' : 'month';
  const route: Route = { view, anchor, screen: example === 'day' ? 'journal' : 'period' };
  const [start, end] = bounds(route);
  const totals = new Map<string, number>();
  const events: Activity[] = [];
  june.forEach((activities, offset) => {
    const date = iso(shift(first, offset));
    for (const { time, title, points } of activities) {
      totals.set(date, (totals.get(date) ?? 0) + points);
      events.push({
        id: `${date}-${time}`,
        date,
        time,
        title: t(title),
        points,
        description: '',
        context: '',
        user_id: 'example',
        version: 1,
        created_at: date,
        updated_at: date,
      });
    }
  });
  events.sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time));
  return { route, events, totals, start, end };
}

type SampleCalendar = ReturnType<typeof exampleCalendar>;

function ExampleBody({ example, calendar }: { example: TourExample; calendar: SampleCalendar }) {
  if (example === 'month' || example === 'week') {
    return <PeriodPanel {...calendar} pagination="example" />;
  }
  if (example === 'day') {
    return <JournalPanel route={calendar.route} events={calendar.events} pagination="example" />;
  }
  if (example === 'rubric') {
    return (
      <RubricPanel
        scoringGuide={{
          notes: '',
          rules: [
            {
              id: 'walk',
              title: t(walk.title),
              points: walk.points,
              unit: t('30 minutes'),
              criteria: t('Count outdoor walks at any pace.'),
            },
            {
              id: 'focus',
              title: t(focus.title),
              points: focus.points,
              unit: t('60 minutes'),
              criteria: t('Work on one task without interruptions.'),
            },
          ],
        }}
      />
    );
  }
  return (
    <>
      <h2 class={panelTitle}>{t('Connections')}</h2>
      <ConnectionList telegramConnected shortcutConfigured={false} />
    </>
  );
}

const explanations: Record<TourExample, string> = {
  month:
    'The numbers under the dates are daily totals. Open Month to see all activities and how close you are to your target.',
  week: 'Choose a numbered tab to compare seven days. The dashed line marks your daily target.',
  day: 'Open a date to see what you logged. On 10 June, a run, focused work and a walk added up to 21 points.',
  rubric: 'You decide how many points each activity earns. Here, a 30-minute walk earns 5 points.',
  connections: 'Telegram is connected in this example. You can log a walk by messaging the bot.',
};

export function ExamplePanel({
  example,
  calendar,
  onReturn,
}: {
  example: TourExample;
  calendar: SampleCalendar;
  onReturn: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    panel.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div class={styles.exampleRail}>
      <aside class={styles.exampleHint}>
        <div class={styles.exampleHeading}>
          <h3 id="first-day-example-title">
            <span class={styles.spotlightStepBadge}>{t('Example')}</span>
            {' · '}
            {t(labels[example])}
          </h3>
          <button
            id="first-day-example-return"
            type="button"
            class={styles.spotlightPrimaryButton}
            onClick={onReturn}
          >
            <svg class={icon} aria-hidden="true">
              <use href="#icon-prev" />
            </svg>
            {t('Back')}
          </button>
        </div>
        <p id="first-day-example-note" class={styles.spotlightBody}>
          {t(explanations[example])}
        </p>
      </aside>
      <section
        ref={panel}
        id="first-day-example"
        class={styles.exampleBody}
        tabIndex={0}
        aria-labelledby="first-day-example-title"
        aria-describedby="first-day-example-note"
      >
        <ExampleBody example={example} calendar={calendar} />
      </section>
    </div>
  );
}
