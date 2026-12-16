import { displayLocale } from '../../shared/i18n/languages.js';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  DEFAULT_TARGET,
  periodTarget,
  pointTargetSchema,
  type PointTarget,
} from '../../shared/targets.js';
import { type Profile } from '../api/account.js';
import { bounds } from '../calendar/model.js';
import { decimalFormatter } from '../i18n/formatters.js';
import { getLanguage, t } from '../i18n/register.js';
import { navigationStore, sessionStore } from '../stores/index.js';
import { icon } from '../ui/controls.styles.js';
import { useAbortLifetime } from '../ui/useAbortLifetime.js';
import * as styles from './TargetSettings.styles.js';

const periods = ['day', 'week', 'month'] as const;
const periodLabels = { day: 'Day', week: 'Week', month: 'Month' };
const rates = { day: '{points} per day', week: '{points} per week', month: '{points} per month' };
const number = (value: number) => decimalFormatter(displayLocale(getLanguage())).format(value);

interface TargetProps {
  profile: Profile;
  open: boolean;
  onError: (error: unknown) => void;
}

function useTargetDraft({ profile, open, onError }: TargetProps) {
  const saved = profile.target ?? DEFAULT_TARGET;
  const [period, setPeriod] = useState<PointTarget['period']>(saved.period);
  const [points, setPoints] = useState(String(saved.points));
  const [saving, setSaving] = useState(false);
  const lifetime = useAbortLifetime(true);
  const parsed = pointTargetSchema.safeParse({ period, points: Number(points) });

  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    setPeriod(saved.period);
    setPoints(String(saved.points));
  }, [open, saved.period, saved.points]);

  const choosePeriod = (next: PointTarget['period']) => {
    if (next === period) {
      return;
    }
    if (parsed.success) {
      const [start, end] = bounds({
        view: next,
        anchor: navigationStore.navState.peek().route.anchor,
      });
      const converted = Math.round(periodTarget(parsed.data, start, end) * 100) / 100;
      setPoints(String(Math.min(100000, Math.max(0.01, converted))));
    }
    setPeriod(next);
  };
  const save = async () => {
    const signal = lifetime.getSignal();
    if (!parsed.success || saving || signal.aborted) {
      return;
    }
    setSaving(true);
    try {
      await sessionStore.saveProfile({ target: parsed.data, expectedAccount: profile.id });
    } catch (error) {
      if (!signal.aborted) {
        onError(error);
      }
    } finally {
      if (!signal.aborted) {
        setSaving(false);
      }
    }
  };

  return { saved, period, points, saving, parsed, setPoints, choosePeriod, save };
}

function TargetForm({
  open,
  period,
  points,
  saving,
  parsed,
  setPoints,
  choosePeriod,
  save,
}: Omit<ReturnType<typeof useTargetDraft>, 'saved'> & { open: boolean }) {
  const previewAnchor = open
    ? navigationStore.navState.value.route.anchor
    : navigationStore.navState.peek().route.anchor;
  return (
    <div class={styles.targetPanel}>
      <p class={styles.targetNote}>
        {t('Choose one period. The others scale proportionally with the number of days.')}
      </p>
      <form
        class={styles.targetForm}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div class={styles.periods} role="group" aria-label={t('Target period')}>
          {periods.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={period === option}
              disabled={saving}
              onClick={() => choosePeriod(option)}
            >
              {t(periodLabels[option])}
            </button>
          ))}
        </div>
        <label for="target-points">{t('Points')}</label>
        <div class={styles.targetInput}>
          <input
            id="target-points"
            type="number"
            inputMode="decimal"
            min="0.01"
            max="100000"
            step="0.01"
            required
            value={points}
            disabled={saving}
            onInput={(event) => setPoints(event.currentTarget.value)}
          />
          <button type="submit" disabled={saving || !parsed.success}>
            <span class={styles.buttonLabels}>
              <span style={{ visibility: saving ? 'hidden' : 'visible' }} aria-hidden={saving}>
                {t('Save target')}
              </span>
              <span style={{ visibility: saving ? 'visible' : 'hidden' }} aria-hidden={!saving}>
                {t('Saving…')}
              </span>
            </span>
          </button>
        </div>
        {parsed.success && (
          <dl class={styles.preview} aria-label={t('Proportional targets')}>
            {periods.map((option) => {
              const [start, end] = bounds({
                view: option,
                anchor: previewAnchor,
              });
              return (
                <div key={option}>
                  <dt>{t(periodLabels[option])}</dt>
                  <dd>{number(periodTarget(parsed.data, start, end))}</dd>
                </div>
              );
            })}
          </dl>
        )}
      </form>
    </div>
  );
}

export function TargetSettings(props: TargetProps) {
  const { saved, ...draft } = useTargetDraft(props);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const wasOpenRef = useRef(false);

  useLayoutEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = props.open;
    if (props.open && !wasOpen && detailsRef.current) {
      detailsRef.current.open = false;
    }
  }, [props.open]);

  return (
    <section id="target-settings" aria-labelledby="target-heading">
      <details ref={detailsRef} id="target-details" class={styles.targetDisclosure}>
        <summary id="target-toggle">
          <svg class={icon} viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="5" />
            <circle cx="12" cy="12" r="1" />
          </svg>
          <div class={styles.summaryCopy}>
            <h3 id="target-heading" class={styles.targetTitle}>
              {t('Point target')}
            </h3>
            <span id="target-summary" class={styles.targetSummary}>
              {t(rates[saved.period], { points: number(saved.points) })}
            </span>
          </div>
          <svg class={icon} aria-hidden="true">
            <use href="#icon-down" />
          </svg>
        </summary>
        <TargetForm open={props.open} {...draft} />
      </details>
    </section>
  );
}
