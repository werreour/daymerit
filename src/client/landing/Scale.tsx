import { useState } from 'preact/hooks';
import { integerFormatter } from '../i18n/formatters.js';
import { Actor } from './Actor.js';
import { landingLocale, text } from './copy.js';

export function Scale() {
  const [target, setTarget] = useState(20);
  const points = target / 4;
  const locale = landingLocale();
  const format = integerFormatter(locale);
  const fraction = new Intl.NumberFormat(locale, { style: 'percent' }).format(points / target);
  return (
    <section class="wrap" id="points" aria-labelledby="scale-title">
      <div class="points split">
        <div class="game">
          <Actor name="hoop" label={text('Scale basket')} score={`+${points}`} />
        </div>
        <div class="copy">
          <h2 id="scale-title">{text('Scale title')}</h2>
          <p>{text('Scale intro')}</p>
          <div class="choice scales" role="group" aria-label={text('Scale choice')}>
            {[20, 100, 1000].map((goal) => (
              <button
                type="button"
                key={goal}
                data-scale={goal}
                aria-pressed={goal === target}
                onClick={() => setTarget(goal)}
              >
                {format.format(goal)}
              </button>
            ))}
          </div>
          <div class="meter" aria-live="polite">
            <div class="meter-row">
              <b>{text('Scale shot')}</b>
              <b class="pop" key={target} id="ratio">
                {text('Scale ratio', { points, target: format.format(target) })}
              </b>
            </div>
            <div class="track"></div>
            <div class="meter-row">
              <span>{text('Scale quarter')}</span>
              <strong>{fraction}</strong>
            </div>
          </div>
          <p class="note">{text('Scale note')}</p>
        </div>
      </div>
    </section>
  );
}
