import { cx } from '@linaria/core';
import type { Guide, Rule } from '../../shared/schemas.js';
import { t } from '../i18n/register.js';
import { Markdown } from '../ui/Markdown.js';
import { pointSummary, signed } from './model.js';
import * as styles from './RubricPanel.styles.js';
import { panelEyebrow, panelNote, panelTitle } from './SidePanel.styles.js';

type Tone = 'positive' | 'negative' | 'neutral';

const scoreToneClass: Record<Tone, string | undefined> = {
  positive: styles.rubricScorePositive,
  negative: styles.rubricScoreNegative,
  neutral: undefined,
};

const valueToneClass: Record<Tone, string> = {
  positive: styles.rubricScoreValuePositive,
  negative: styles.rubricScoreValueNegative,
  neutral: styles.rubricScoreValueNeutral,
};

function pointTone(points: number): Tone {
  if (points > 0) {
    return 'positive';
  }
  if (points < 0) {
    return 'negative';
  }
  return 'neutral';
}

function rangeTone(min: number, max: number): Tone {
  if (min >= 0 && max > 0) {
    return 'positive';
  }
  if (max <= 0 && min < 0) {
    return 'negative';
  }
  return 'neutral';
}

function RuleScore({ points }: { points: Rule['points'] }) {
  const isRange = typeof points === 'object';
  const min = isRange ? points.min : points;
  const max = isRange ? points.max : points;
  const label = isRange
    ? t('{min} to {max} points', { min: signed(min), max: signed(max) })
    : pointSummary(min);
  const badgeTone = rangeTone(min, max);
  const minTone = pointTone(min);
  const maxTone = pointTone(max);

  return (
    <span
      class={cx(
        styles.rubricScore,
        scoreToneClass[badgeTone],
        badgeTone,
        isRange && 'rubric-score-range',
      )}
      aria-label={label}
    >
      <span class={cx(valueToneClass[minTone], minTone)}>{signed(min)}</span>
      {isRange && (
        <>
          <span class={styles.rubricScoreSeparator}>{t('to')}</span>
          <span class={cx(valueToneClass[maxTone], maxTone)}>{signed(max)}</span>
        </>
      )}
    </span>
  );
}

export function RubricPanel({
  scoringGuide,
  hideHeading = false,
}: {
  scoringGuide: Guide;
  hideHeading?: boolean | undefined;
}) {
  return (
    <>
      {!hideHeading && (
        <>
          <p class={panelEyebrow}>{t('Scoring guide')}</p>
          <h2 class={panelTitle}>{t('How points work')}</h2>
        </>
      )}
      {scoringGuide.notes && (
        <Markdown source={scoringGuide.notes} className={cx(styles.rubricNotes, 'rubric-notes')} />
      )}
      {!scoringGuide.rules.length && (
        <p class={panelNote}>
          {t('No rules yet. Tell the bot how you want to score an activity.')}
        </p>
      )}
      {scoringGuide.rules.map((rule) => (
        <section key={rule.id} class={cx(styles.rubricRule, 'rubric-rule')}>
          <div class={cx(styles.rubricRuleHeading, 'rubric-rule-heading')}>
            <h3>{rule.title}</h3>
            <RuleScore points={rule.points} />
          </div>
          <p class={styles.rubricUnit}>{t('Per {unit}', { unit: rule.unit })}</p>
          <Markdown source={rule.criteria} />
        </section>
      ))}
    </>
  );
}
