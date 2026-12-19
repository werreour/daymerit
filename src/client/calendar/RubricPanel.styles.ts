import { MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';
import { markdown } from '../ui/Markdown.styles.js';

export const rubricNotes = css`
  margin-top: 20px;
  color: var(--muted);
  white-space: normal;
  overflow-wrap: anywhere;

  @media ${MOBILE_MEDIA} {
    &:first-child {
      margin-top: 0;
    }
  }
`;

export const RubricUnit = styled.p`
  color: var(--muted);
  margin-top: 3px;
  font-size: var(--text-small);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
`;

export const RubricRule = styled.section`
  border-top: 1px solid var(--line);
  margin-top: 22px;
  padding-top: 17px;

  @media ${MOBILE_MEDIA} {
    &:first-child {
      border-top: 0;
      margin-top: 0;
      padding-top: 0;
    }
  }

  h3 {
    margin: 0;
    font-size: var(--text-body);
    line-height: 24px;
    overflow-wrap: anywhere;
  }

  .${markdown} {
    margin-top: 12px;
  }
`;

export const RubricRuleHeading = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) max-content;
  align-items: start;
  gap: var(--space-3);
`;

export const RubricScore = styled.span`
  display: inline-flex;
  align-items: baseline;
  gap: var(--space-1-5);
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  white-space: nowrap;
  background: var(--soft);
  font-size: var(--text-label);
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
  color: var(--selected-text);
`;

export const rubricScoreValueNegative = css`
  color: var(--danger-text);
`;

export const rubricScoreValueNeutral = css`
  color: var(--ink);
`;

export const RubricScoreSeparator = styled.span`
  color: var(--muted);
  font-size: var(--text-caption);
  font-weight: 450;
`;
