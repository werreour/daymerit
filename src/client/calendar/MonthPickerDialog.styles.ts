import { MOBILE_MEDIA, NARROW_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';
import { icon } from '../ui/controls.styles.js';

export const monthPickerDialog = css`
  overflow: visible;
  width: min(374px, calc(100% - 38px));
  padding: 0 25px 25px;
  border-radius: var(--radius-sheet);
  box-shadow: 0 18px 70px #1c302128;

  @media ${MOBILE_MEDIA} {
    width: 100%;
    max-width: 100%;
    border-radius: 22px 22px 0 0;
    box-shadow: 0 -10px 32px rgba(22, 37, 25, 0.14);
    overscroll-behavior: contain;
    padding: 0 22px max(24px, env(safe-area-inset-bottom));
  }

  @media ${NARROW_MEDIA} {
    padding: 0 20px max(24px, env(safe-area-inset-bottom));
  }
`;

export const MonthPickerHeading = styled.div`
  margin: 0 -25px;
  padding: 20px 25px 14px;
  border-bottom: 1px solid var(--dark-line, #eef1eb);

  @media ${MOBILE_MEDIA} {
    margin: 0 -22px;
    padding: 12px 22px 12px;
  }

  @media ${NARROW_MEDIA} {
    margin: 0 -20px;
    padding: 12px 20px 12px;
  }
`;

export const MonthPickerHeadingRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  min-height: var(--control-size);

  h2 {
    margin: 0;
    font-size: 26px;
    line-height: 1.2;
    font-weight: 700;
    letter-spacing: -0.03em;
  }
`;

export const MonthFields = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  margin-top: 20px;
`;

export const SelectField = styled.div`
  position: relative;
  min-width: 0;

  label {
    display: block;
    font-size: var(--text-small);
    font-weight: 600;
    color: var(--muted);
    margin-bottom: 6px;
  }
`;

export const SelectTrigger = styled.button`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  width: 100%;
  min-height: 48px;
  height: auto;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--border);
  background: var(--dark-paper, #fafbf9);
  border-radius: var(--radius-input);
  text-align: left;
  font-size: var(--text-control);
  font-weight: 550;
  color: var(--ink);

  .${icon} {
    width: 15px;
    height: 15px;
    color: var(--dark-muted, #64705e);
  }

  &:hover {
    border-color: var(--dark-positive, #b7c8ad);
  }

  &[aria-expanded='true'] {
    border-color: var(--dark-focus, #93af7e);
    background: var(--surface);
  }
`;

export const optionHighlighted = css`
  background: var(--dark-soft, #e7efdc);
`;

export const SelectOptions = styled.div`
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  z-index: 3;
  max-height: min(228px, 35svh);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 5px;
  background: var(--surface);
  border: 1px solid var(--control-line);
  border-radius: var(--radius-card);
  box-shadow:
    0 6px 12px #20332110,
    0 18px 36px #20332112;

  [role='option'] {
    padding: 8px 10px;
    min-height: 36px;
    border-radius: 7px;
    font-size: var(--text-label);
    cursor: pointer;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  [aria-selected='true'] {
    background: var(--dark-accent-soft, #edf4e3);
    font-weight: 650;

    &::after {
      content: '✓';
      font-size: var(--text-small);
      color: var(--dark-positive, #4a6b30);
    }
  }

  .${optionHighlighted}, [role='option']:hover {
    background: var(--dark-soft, #e7efdc);
  }
`;
