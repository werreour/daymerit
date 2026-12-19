import { ChoiceGroup } from './ChoiceGroup.styles.js';
import { Eyebrow } from './Typography.styles.js';
import { WeekSection } from './Week.styles.js';
import { useState } from 'preact/hooks';
import {
  cachedDateFormatter,
  integerFormatter,
  shortDayFormatter,
  weekdayShortFormatter,
} from '../../browser/i18n/formatters.js';
import { landingLocale, text, type LandingKey } from './copy.js';
import { stagger, useReveal } from './useReveal.js';

type Entry = [label: LandingKey, points: number, minutesAfterMidnight?: number];
const latestBedtime = 135;
const records: Entry[][] = [
  [
    ['Week project', 12],
    ['Week reading', 3],
    ['Week walk home', 2],
  ],
  [
    ['Week workout', 7],
    ['Week project', 18],
    ['Week bedtime', -2, 70],
  ],
  [
    ['Week project', 12],
    ['Week reading', 3],
    ['Week bedtime', -2, 45],
  ],
  [
    ['Week project', 24],
    ['Week call', 2],
    ['Week bedtime', -2, latestBedtime],
  ],
  [
    ['Week shipped', 20],
    ['Week walk', 3],
    ['Week dinner', 4],
  ],
  [
    ['Week workout', 7],
    ['Week reading', 3],
    ['Week grandma', 6],
  ],
  [
    ['Week book', 6],
    ['Week park', 4],
    ['Week lunch', 3],
  ],
];
const december = (index: number) => Date.UTC(2026, 11, 7 + index);
const totals = records.map((entries) => entries.reduce((sum, [, points]) => sum + points, 0));
const weeklyTotal = totals.reduce((sum, points) => sum + points, 0);
const targets = [10, 20, 30];
const maxTarget = Math.max(...targets);
const questions = { fit: 'Week ask goal', good: 'Week ask good', bad: 'Week ask bad' } as const;
type Question = keyof typeof questions;

function bedtime(locale: string, minutes: number) {
  const format = cachedDateFormatter(locale, { timeStyle: 'short' });
  return format.format(Date.UTC(2026, 11, 7, 0, minutes));
}

function response(question: Question, goal: number, locale: string) {
  if (question === 'good') {
    return text('Week answer good');
  }
  if (question === 'bad') {
    return text('Week answer bad', { time: bedtime(locale, latestBedtime) });
  }
  const score = integerFormatter(locale);
  const minimum = Math.min(...totals);
  const maximum = Math.max(...totals);
  if (goal <= minimum) {
    return text('Week answer easy', { minimum: score.format(minimum) });
  }
  if (goal > maximum) {
    return text('Week answer hard', { maximum: score.format(maximum), goal: score.format(goal) });
  }
  return text('Week answer fit', { shortfall: score.format(goal * records.length - weeklyTotal) });
}

function growBars(chart: HTMLDivElement) {
  return stagger(
    chart.querySelectorAll('[data-week-bar]'),
    [{ transform: 'scaleY(.04)' }, { transform: 'none' }],
    510,
    55,
  );
}

function Calendar({ goal, locale }: { goal: number; locale: string }) {
  const [selected, select] = useState(4);
  const chart = useReveal(growBars);
  const score = integerFormatter(locale);
  const date = cachedDateFormatter(locale, { day: 'numeric', month: 'long', weekday: 'long' });
  const weekday = weekdayShortFormatter(locale);
  const range = shortDayFormatter(locale).formatRange(december(0), december(records.length - 1));
  return (
    <div class="calendar">
      <div class="date">
        <svg aria-hidden="true">
          <use href="#cal" />
        </svg>
        {range} <span>{text('Week label')}</span>
      </div>
      <div class="total">
        <b id="week-score">{score.format(weeklyTotal)}</b>
        <span key={goal} class="pop" id="week-goal">
          {text('Week goal', { points: score.format(goal * records.length) })}
        </span>
        <span class="ink">{text('Week hint')}</span>
      </div>
      <div
        ref={chart}
        id="chart"
        role="group"
        aria-label={text('Week day picker')}
        style={{ '--goal-ratio': String(goal / maxTarget) }}
      >
        {totals.map((points, i) => (
          <button
            type="button"
            key={i}
            data-date={i}
            aria-pressed={i === selected}
            aria-label={text('Week day score', {
              day: date.format(december(i)),
              points: score.format(points),
            })}
            onClick={() => select(i)}
          >
            <span class="column">
              <span
                data-week-bar
                class="bar"
                style={{ '--height': `${(100 * points) / maxTarget}%` }}
              >
                <b>{score.format(points)}</b>
              </span>
            </span>
            {weekday.format(december(i))}
          </button>
        ))}
      </div>
      <div id="events" aria-live="polite">
        <div key={selected} class="pop">
          <h4>{date.format(december(selected))}</h4>
          {records[selected]?.map(([key, points, minutes]) => (
            <p key={key} class={points < 0 ? 'late' : ''}>
              {minutes === undefined ? text(key) : text(key, { time: bedtime(locale, minutes) })}
              <b>
                {points < 0 ? '−' : '+'}
                {score.format(Math.abs(points))}
              </b>
            </p>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Week() {
  const [goal, setGoal] = useState(20);
  const [question, ask] = useState<Question>('fit');
  const locale = landingLocale();
  const answer = response(question, goal, locale);
  return (
    <WeekSection class="wrap section" id="week" aria-labelledby="week-title">
      <Eyebrow>
        <svg aria-hidden="true">
          <use href="#clock" />
        </svg>
        {text('Week eyebrow')}
      </Eyebrow>
      <h2 id="week-title">{text('Week title')}</h2>
      <p class="recap-intro">{text('Week intro')}</p>
      <div class="split recap">
        <Calendar goal={goal} locale={locale} />
        <div class="reflection">
          <h3>{text('Week reflection')}</h3>
          <p>{text('Week try goals')}</p>
          <div class="try-target">
            <span>{text('Week points per day')}</span>
            <ChoiceGroup
              data-sliding-choice
              class="targets"
              role="group"
              aria-label={text('Week goal picker')}
            >
              {targets.map((value) => (
                <button
                  type="button"
                  key={value}
                  data-target={value}
                  aria-pressed={goal === value}
                  onClick={() => {
                    setGoal(value);
                    ask('fit');
                  }}
                >
                  {integerFormatter(locale).format(value)}
                </button>
              ))}
            </ChoiceGroup>
          </div>
          <div class="questions" role="group" aria-label={text('Week conversation')}>
            {(['fit', 'good', 'bad'] as const).map((key) => (
              <button
                type="button"
                key={key}
                data-review={key}
                aria-pressed={question === key}
                onClick={() => ask(key)}
              >
                {text(questions[key])}
              </button>
            ))}
          </div>
          <div class="bot-answer" aria-live="polite">
            <div class="bot-name">
              <img src="/favicon.svg" width="26" height="26" alt="" />
              Daymerit
            </div>
            <div key={answer} class="pop" id="answer">
              {answer}
            </div>
          </div>
        </div>
      </div>
    </WeekSection>
  );
}
