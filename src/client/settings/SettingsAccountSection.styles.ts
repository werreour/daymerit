import { NARROW_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';

export const AccountCard = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) max-content max-content;
  column-gap: var(--space-2);
  container-type: inline-size;

  & > div {
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
  }

  & > div > * {
    grid-column: 1 / -1;
  }
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  background: var(--surface);
`;

export const accountRow = css`
  display: grid;
  gap: var(--space-2-5);
  padding: 14px;

  & + & {
    border-top: 1px solid var(--line);
  }

  @media ${NARROW_MEDIA} {
    padding: 12px;
  }
`;

export const AccountRowHeader = styled.span`
  display: grid;
  gap: 3px;
`;

export const AccountFieldLabel = styled.span`
  font-size: var(--text-caption);
  font-weight: 550;
  line-height: 1.3;
  color: var(--muted);
`;

export const AccountEmailValue = styled.span`
  margin: 0;
  color: var(--ink);
  font-size: var(--text-control);
  font-weight: 550;
  line-height: 1.4;
  overflow-wrap: anywhere;
`;

export const VerifiedMark = styled.span`
  color: var(--positive);
`;

export const accountEmptyValue = css`
  margin: 0;
  color: var(--muted);
  font-size: var(--text-label);
  line-height: 1.45;
`;

export const AccountStatusBanner = styled.p`
  margin: 0;
  padding: 9px 12px;
  border: 1px solid var(--dark-accent-border, #dce7d3);
  border-radius: var(--radius-button);
  background: var(--dark-accent-soft, #f2f7ed);
  color: var(--dark-positive, #36522f);
  font-size: var(--text-small);
  line-height: 1.45;
`;

export const EmailActions = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: var(--space-2);

  @media ${NARROW_MEDIA} {
    gap: var(--space-1-5);
  }
`;

export const EmailActionPrimary = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--control-size);
  padding: 0 13px;
  border: 1px solid var(--dark-accent-border, #d5e0cf);
  border-radius: var(--radius-input);
  background: var(--control-bg);
  color: var(--ink);
  font-size: var(--text-label);
  font-weight: 550;
  line-height: 1.2;

  @media (hover: hover) {
    &:hover:not(:disabled) {
      background: var(--dark-accent-hover, #e3ecd8);
      border-color: var(--dark-border, #c5d6bc);
    }
  }

  @media ${NARROW_MEDIA} {
    padding: 0 11px;
    font-size: 13.5px;
  }
`;
