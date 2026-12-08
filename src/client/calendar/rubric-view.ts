import type { Guide } from '../../shared/schemas.js';
import { t } from '../i18n/register.js';
import { markdownBlock } from '../ui/markdown.js';
import { createElement as element } from '../ui/dom.js';
import { signed } from './model.js';
export function renderRubric(content: HTMLElement, scoringGuide: Guide) {
  content.append(
    element('p', 'panel-eyebrow', t('Scoring guide')),
    element('h2', 'panel-title', t('How points work')),
  );
  if (scoringGuide.notes) content.append(markdownBlock(scoringGuide.notes, 'rubric-notes'));
  if (!scoringGuide.rules.length)
    content.append(
      element(
        'p',
        'panel-note',
        t('No rules yet. Tell the bot how you want to score an activity.'),
      ),
    );
  for (const rule of scoringGuide.rules) {
    const item = element('section', 'rubric-rule');
    const heading = element('div', 'rubric-rule-heading');
    const min = typeof rule.points === 'object' ? rule.points.min : rule.points;
    const max = typeof rule.points === 'object' ? rule.points.max : rule.points;
    const tone = min >= 0 && max > 0 ? 'positive' : max <= 0 && min < 0 ? 'negative' : 'neutral';
    const score = element('span', 'rubric-score ' + tone);
    const value = (points: number) =>
      element(
        'span',
        'rubric-score-value ' + (points < 0 ? 'negative' : points > 0 ? 'positive' : 'neutral'),
        signed(points),
      );
    score.append(value(min));
    if (typeof rule.points === 'object') {
      score.classList.add('rubric-score-range');
      score.append(element('span', 'rubric-score-separator', t('to')), value(max));
    }
    score.setAttribute(
      'aria-label',
      (typeof rule.points === 'object'
        ? signed(min) + ' ' + t('to') + ' ' + signed(max)
        : signed(min)) +
        ' ' +
        t('points'),
    );
    heading.append(element('h3', '', rule.title), score);
    item.append(
      heading,
      element('p', 'rubric-unit', t('Per {unit}', { unit: rule.unit })),
      markdownBlock(rule.criteria),
    );
    content.append(item);
  }
}
