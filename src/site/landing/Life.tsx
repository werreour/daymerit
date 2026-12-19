import { ChoiceGroup } from './ChoiceGroup.styles.js';
import { HiddenLabel, Eyebrow } from './Typography.styles.js';
import { LifeSection } from './Life.styles.js';
import { useCallback, useContext, useRef, useState } from 'preact/hooks';
import { Actor, MotionContext } from './Actor.js';
import { text, type LandingKey } from './copy.js';
import { stagger, useReveal } from './useReveal.js';

interface Era {
  name: 'study' | 'job' | 'family';
  year: number;
  title: LandingKey;
  label: LandingKey;
  events: [LandingKey, number][];
}

const eras: Era[] = [
  {
    name: 'study',
    year: 2016,
    title: 'Life study',
    label: 'Life study image',
    events: [
      ['Life chapters', 8],
      ['Life problems', 6],
      ['Life pool', 4],
    ],
  },
  {
    name: 'job',
    year: 2021,
    title: 'Life job',
    label: 'Life job image',
    events: [
      ['Life design', 10],
      ['Life colleague', 5],
      ['Life walk', 3],
    ],
  },
  {
    name: 'family',
    year: 2026,
    title: 'Life family',
    label: 'Life family image',
    events: [
      ['Life outing', 7],
      ['Life nap', 6],
      ['Life meal', 5],
    ],
  },
];

function EraScores({ era }: { era: Era }) {
  const total = era.events.reduce((sum, [, points]) => sum + points, 0);
  const [earned, setEarned] = useState(total);
  const countUp = useCallback(
    (container: HTMLDivElement) => {
      const step = 180;
      const stop = stagger(
        container.querySelectorAll('li b'),
        [
          { transform: 'translateY(7px) scale(.8)', opacity: 0.15 },
          { transform: 'translateY(-2px) scale(1.09)', offset: 0.73 },
          { transform: 'none', opacity: 1 },
        ],
        330,
        step,
      );
      setEarned(0);
      const timers = era.events.map(([, points], index) =>
        window.setTimeout(() => setEarned((sum) => sum + points), step * index + 130),
      );
      return () => {
        stop();
        timers.forEach((timer) => window.clearTimeout(timer));
        setEarned(total);
      };
    },
    [era, total],
  );
  const box = useReveal(countUp);
  return (
    <div class="era-body" ref={box}>
      <h3 id={`era-${era.name}`}>{text(era.title)}</h3>
      <ul>
        {era.events.map(([label, points]) => (
          <li key={label}>
            {text(label)} <b>+{points}</b>
          </li>
        ))}
      </ul>
      <div class="sum">
        <span
          class={earned ? 'sum-track' : 'sum-track counting'}
          style={{ '--earned': String(earned / total) }}
        />
        <HiddenLabel>{text('Life score')}</HiddenLabel>
        <strong aria-hidden="true">
          <span class={earned === total ? 'sum-number big' : 'sum-number'}>{earned}</span>{' '}
          <small>/ 20</small>
        </strong>
      </div>
    </div>
  );
}

function Timeline() {
  const [active, select] = useState(0);
  const years = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const motion = useContext(MotionContext);
  function choose(index: number) {
    const strip = years.current;
    if (strip) {
      strip.scrollTo({
        left: (strip.scrollWidth / eras.length) * index,
        behavior: motion ? 'smooth' : 'instant',
      });
    }
  }
  function sync() {
    const strip = years.current;
    if (!strip || !picker.current) {
      return;
    }
    const distance = strip.scrollWidth - strip.clientWidth;
    const progress = distance ? Math.max(0, Math.min(1, strip.scrollLeft / distance)) : 0;
    const offset = progress * (eras.length - 1);
    picker.current.style.setProperty('--year-offset', String(offset));
    select(Math.round(offset));
  }
  return (
    <>
      <ChoiceGroup
        ref={picker}
        class="era-pick sliding"
        role="group"
        aria-label={text('Life year picker')}
      >
        {eras.map(({ year }, index) => (
          <button
            type="button"
            key={year}
            data-era={index}
            aria-pressed={index === active}
            onClick={() => choose(index)}
          >
            {year}
          </button>
        ))}
      </ChoiceGroup>
      <div class="years" ref={years} onScroll={sync}>
        {eras.map((era) => (
          <article
            key={era.name}
            class={`era era-${era.name}`}
            aria-labelledby={`year-${era.name} era-${era.name}`}
          >
            <div class="era-art">
              <Actor name={era.name} label={text(era.label)} />
              <div id={`year-${era.name}`} class="ink era-year">
                {era.year}
              </div>
            </div>
            <EraScores era={era} />
          </article>
        ))}
      </div>
    </>
  );
}

export function Life() {
  const score = text('Life score');
  const [intro, end] = text('Life intro', { score }).split(score);
  return (
    <LifeSection id="life" class="wrap section" aria-labelledby="life-title">
      <div class="life-intro">
        <div>
          <Eyebrow>
            <svg aria-hidden="true">
              <use href="#cal" />
            </svg>
            {text('Life eyebrow')}
          </Eyebrow>
          <h2 id="life-title">
            {text('Life title')}
            <br />
            {text('Life subtitle')}
          </h2>
        </div>
        <p>
          {intro}
          <strong>{score}</strong>
          {end}
        </p>
      </div>
      <Timeline />
      <div class="life-take">
        <h3>{text('Life comparison')}</h3>
        <p>{text('Life takeaway')}</p>
      </div>
    </LifeSection>
  );
}
