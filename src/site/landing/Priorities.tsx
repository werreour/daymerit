import { ChoiceGroup } from './ChoiceGroup.styles.js';
import { MarkedText, Swoosh, Note } from './Typography.styles.js';
import { PrioritiesSection } from './Priorities.styles.js';
import { useLayoutEffect, useState } from 'preact/hooks';
import type { ReadingAward } from './Log.js';
import { currentLanguage, text } from './copy.js';

function Introduction() {
  const compact = currentLanguage.value === 'ja' || currentLanguage.value === 'zh';
  return (
    <div class="copy">
      <h2 id="rules-title">
        {text('Priority yesterday')}
        <br />
        {text('Priority today')}
        {!compact && ' '}
        <MarkedText>
          {text('Priority deadline')}
          <Swoosh viewBox="0 0 350 22" preserveAspectRatio="none" aria-hidden="true">
            <path d="M2 12Q134 -3 326 6Q368 13 330 14Q235 9 10 22Q-3 20 2 12Z" />
          </Swoosh>
        </MarkedText>
      </h2>
      <p>{text('Priority setup')}</p>
      <p>{text('Priority change')}</p>
      <Note>
        {text('Priority history')}
        <br />
        {text('Priority update')}
      </Note>
    </div>
  );
}

function ScoringPaper({ reading, points }: { reading: boolean; points: number }) {
  return (
    <div class="paper">
      <h3>{text('Priority rules')}</h3>
      <div id="rubric" class="pop">
        <div class={reading ? 'rule favorite' : 'rule'}>
          <svg aria-hidden="true">
            <use href="#book" />
          </svg>
          {text('Priority read label')}
          <b class="big" id="read-score">
            +{reading ? points : 1}
          </b>
        </div>
        <div class={reading ? 'rule' : 'rule favorite'}>
          <svg aria-hidden="true">
            <use href="#bag" />
          </svg>
          {text('Priority work label')}
          <b class="big" id="work-score">
            +{reading ? 2 : 6}
          </b>
        </div>
        <div class="rule">
          <svg aria-hidden="true">
            <use href="#moon" />
          </svg>
          {text('Priority sleep label')}
          <b class="loss">−2</b>
        </div>
      </div>
      <div class="ink" id="scribble">
        {text(reading ? 'Priority books note' : 'Priority work note')}
      </div>
    </div>
  );
}

function Sheet({ award }: { award: ReadingAward }) {
  const points = award?.points ?? 3;
  const [reading, setReading] = useState(true);
  useLayoutEffect(() => setReading(true), [award]);
  return (
    <div class="sheet-demo">
      <ChoiceGroup
        data-sliding-choice
        class="priorities"
        role="group"
        aria-label={text('Priority choice')}
      >
        <button
          type="button"
          data-goal="books"
          aria-pressed={reading}
          onClick={() => setReading(true)}
        >
          {text('Priority books')}
        </button>
        <button
          type="button"
          data-goal="work"
          aria-pressed={!reading}
          onClick={() => setReading(false)}
        >
          {text('Priority work')}
        </button>
      </ChoiceGroup>
      <ScoringPaper reading={reading} points={points} key={String(reading)} />
      <div class="impact" aria-live="polite">
        <span>
          {text('Priority hours')}
          <br />
          {text('Priority pages')}
        </span>
        <svg aria-hidden="true" viewBox="0 0 64 18">
          <path d="M1 11q30-6 59-2m-9-6 10 6-10 7" />
        </svg>
        <b id="impact" key={String(reading)} class="big">
          {text('Scale ratio', { points: reading ? 6 : 18, target: 20 })}
        </b>
      </div>
    </div>
  );
}

export function Priorities({ award }: { award: ReadingAward }) {
  return (
    <PrioritiesSection class="wrap split section" id="priorities" aria-labelledby="rules-title">
      <Introduction />
      <Sheet award={award} />
    </PrioritiesSection>
  );
}
