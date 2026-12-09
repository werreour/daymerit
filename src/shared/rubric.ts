import { fail } from './errors.js';
import { guide, parse } from './schemas.js';
import type { Guide, Rule } from './schemas.js';
export function validateDocument(value: unknown): asserts value is Guide {
  parse(guide, value);
}
export function guideHasContent(document: Guide): boolean {
  const initialNotes =
    'Target: 20 points per day. Add or change scoring rules only at the owner request. Ask for the score when no rule applies.';
  return (
    document.rules.length > 0 ||
    Boolean(document.notes.trim() && document.notes.trim() !== initialNotes)
  );
}
export function scoreForRule(rule: Rule, quantity: unknown, selected: unknown, reason: unknown) {
  if (
    typeof quantity !== 'number' ||
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    quantity > 10000
  ) {
    fail('Invalid quantity.');
  }
  let value = rule.points;
  if (typeof value === 'object') {
    if (
      typeof selected !== 'number' ||
      !Number.isInteger(selected) ||
      selected < value.min ||
      selected > value.max
    ) {
      fail('Choose unitPoints within the rule range.');
    }
    if (typeof reason !== 'string' || !reason.trim() || reason.length > 2000) {
      fail('Explain the selected value using the range criteria.');
    }
    value = selected;
  } else if (selected !== undefined && selected !== null && selected !== value) {
    fail('Fixed rule points cannot be overridden.');
  }
  const points = value * quantity;
  if (!Number.isInteger(points) || Math.abs(points) > 999) {
    fail('The resulting score must be an integer between -999 and 999.');
  }
  return points;
}

function ruleMarkdown(rule: Rule): string {
  const points =
    typeof rule.points === 'object' ? `${rule.points.min} to ${rule.points.max}` : rule.points;
  return `## ${rule.title}

Rule ID: \`${rule.id}\`

Points per ${rule.unit}: ${points}

${rule.criteria}`;
}

export function rubricMarkdown(document: Guide): string {
  const introduction = document.notes ? `# Scoring guide\n\n${document.notes}` : '# Scoring guide';
  const rules = document.rules.map(ruleMarkdown).join('\n\n');
  return rules ? `${introduction}\n\n${rules}` : introduction;
}
