import { cx } from '@linaria/core';
import type { Guide, Rule } from '../../shared/schemas.js';
import { t } from '../i18n/register.js';
import { Markdown } from '../ui/Markdown.js';
import { pointSummary, signed } from './model.js';
import {
  rubricNotes,
  RubricRule,
  RubricRuleHeading,
  RubricScore,
  rubricScoreNegative,
  rubricScorePositive,
  RubricScoreSeparator,
  rubricScoreValueNegative,
  rubricScoreValueNeutral,
  rubricScoreValuePositive,
  RubricUnit,
} from './RubricPanel.styles.js';
import { PanelEyebrow, PanelNote, PanelTitle } from './SidePanel.styles.js';

type Tone = 'positive' | 'negative' | 'neutral';

const scoreToneClass: Record<Tone, string | undefined> = {
  positive: rubricScorePositive,
  negative: rubricScoreNegative,
  neutral: undefined,
};

const valueToneClass: Record<Tone, string> = {
  positive: rubricScoreValuePositive,
  negative: rubricScoreValueNegative,
  neutral: rubricScoreValueNeutral,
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
    <RubricScore
      class={cx(scoreToneClass[badgeTone], badgeTone, isRange && 'rubric-score-range')}
      aria-label={label}
    >
      <span class={cx(valueToneClass[minTone], minTone)}>{signed(min)}</span>
      {isRange && (
        <>
          <RubricScoreSeparator>{t('to')}</RubricScoreSeparator>
          <span class={cx(valueToneClass[maxTone], maxTone)}>{signed(max)}</span>
        </>
      )}
    </RubricScore>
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
          <PanelEyebrow>{t('Scoring guide')}</PanelEyebrow>
          <PanelTitle>{t('How points work')}</PanelTitle>
        </>
      )}
      {scoringGuide.notes && (
        <Markdown source={scoringGuide.notes} className={cx(rubricNotes, 'rubric-notes')} />
      )}
      {!scoringGuide.rules.length && (
        <PanelNote>{t('No rules yet. Tell the bot how you want to score an activity.')}</PanelNote>
      )}
      {scoringGuide.rules.map((rule) => (
        <RubricRule key={rule.id} class="rubric-rule">
          <RubricRuleHeading class="rubric-rule-heading">
            <h3>{rule.title}</h3>
            <RuleScore points={rule.points} />
          </RubricRuleHeading>
          <RubricUnit>{t('Per {unit}', { unit: rule.unit })}</RubricUnit>
          <Markdown source={rule.criteria} />
        </RubricRule>
      ))}
    </>
  );
}
