import { guide, parse } from './schemas.js';
import type { Guide, Rule } from './schemas.js';
export const ruleSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    unit: { type: 'string' },
    criteria: {
      type: 'string',
      description: 'English Markdown scoring criteria. Preserve formatting when editing.',
    },
    points: {
      anyOf: [
        { type: 'integer', minimum: -999, maximum: 999 },
        {
          type: 'object',
          properties: {
            min: { type: 'integer', minimum: -999, maximum: 999 },
            max: { type: 'integer', minimum: -999, maximum: 999 },
          },
          required: ['min', 'max'],
          additionalProperties: false,
        },
      ],
    },
  },
  required: ['id', 'title', 'unit', 'criteria', 'points'],
  additionalProperties: false,
};
export const documentSchema = {
  type: 'object',
  properties: {
    notes: {
      type: 'string',
      description:
        'English Markdown general scoring instructions, shown above all rules. Preserve unrelated instructions.',
    },
    rules: { type: 'array', items: ruleSchema, maxItems: 200 },
  },
  required: ['notes', 'rules'],
  additionalProperties: false,
};
export function validateDocument(
  value: unknown,
  fail: (message: string, status?: number) => never,
): asserts value is Guide {
  parse(guide, value);
  if (/[\p{Script=Cyrillic}\p{Script=Han}\p{Script=Arabic}]/u.test(JSON.stringify(value)))
    fail('Store scoring guide text in English.');
}
export function scoreForRule(
  rule: Rule,
  quantity: unknown,
  selected: unknown,
  reason: unknown,
  fail: (message: string, status?: number) => never,
) {
  if (
    typeof quantity !== 'number' ||
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    quantity > 10000
  )
    fail('Invalid quantity.');
  let value = rule.points;
  if (typeof value === 'object') {
    if (
      typeof selected !== 'number' ||
      !Number.isInteger(selected) ||
      selected < value.min ||
      selected > value.max
    )
      fail('Choose unitPoints within the rule range.');
    if (typeof reason !== 'string' || !reason.trim() || reason.length > 2000)
      fail('Explain the selected value using the range criteria.');
    value = selected;
  } else if (selected !== undefined && selected !== null && selected !== value)
    fail('Fixed rule points cannot be overridden.');
  const points = value * quantity;
  if (!Number.isInteger(points) || Math.abs(points) > 999)
    fail('The resulting score must be an integer between -999 and 999.');
  return points;
}

export function rubricMarkdown(document: Guide) {
  return [
    '# Scoring guide',
    document.notes,
    ...document.rules.map((rule: Rule) =>
      [
        '## ' + rule.title,
        'Rule ID: `' + rule.id + '`',
        'Points per ' +
          rule.unit +
          ': ' +
          (typeof rule.points === 'object'
            ? rule.points.min + ' to ' + rule.points.max
            : rule.points),
        rule.criteria,
      ].join('\n\n'),
    ),
  ]
    .filter(Boolean)
    .join('\n\n');
}
