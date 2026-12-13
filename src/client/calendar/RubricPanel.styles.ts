import { css } from '@linaria/core';
import { markdown } from '../ui/Markdown.styles.js';

export const rubricNotes = css`
  margin-top: 20px;
  color: var(--muted);
  white-space: normal;
  overflow-wrap: anywhere;

  @media (max-width: 760px) {
    &:first-child {
      margin-top: 0;
    }
  }
`;

export const rubricUnit = css`
  color: var(--muted);
  margin-top: 3px;
  font-size: 13px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
`;

export const rubricRule = css`
  border-top: 1px solid var(--line);
  margin-top: 22px;
  padding-top: 17px;

  @media (max-width: 760px) {
    &:first-child {
      border-top: 0;
      margin-top: 0;
      padding-top: 0;
    }
  }

  h3 {
    margin: 0;
    font-size: 16px;
    line-height: 24px;
    overflow-wrap: anywhere;
  }

  .${markdown} {
    margin-top: 12px;
  }
`;

export const rubricRuleHeading = css`
  display: grid;
  grid-template-columns: minmax(0, 1fr) max-content;
  align-items: start;
  gap: 12px;
`;

export const rubricScore = css`
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  padding: 2px 8px;
  border-radius: 999px;
  white-space: nowrap;
  background: var(--soft);
  font-size: 14px;
  line-height: 20px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
`;

export const rubricScorePositive = css`
  background: var(--dark-accent-soft, #eaf5d8);
`;

export const rubricScoreNegative = css`
  background: var(--dark-danger-soft, #f9eeeb);
`;

export const rubricScoreValuePositive = css`
  color: var(--dark-positive, #36551c);
`;

export const rubricScoreValueNegative = css`
  color: var(--dark-negative, #a34632);
`;

export const rubricScoreValueNeutral = css`
  color: var(--ink);
`;

export const rubricScoreSeparator = css`
  color: var(--muted);
  font-size: 12px;
  font-weight: 450;
`;
