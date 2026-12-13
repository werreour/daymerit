import { css } from '@linaria/core';
import { icon } from '../ui/controls.styles.js';

export const monthPickerDialog = css`
  overflow: visible;
  width: min(374px, calc(100% - 38px));
  padding: 0 25px 25px;
  border-radius: 20px;
  box-shadow: 0 18px 70px #1c302128;

  @media (max-width: 760px) {
    width: 100%;
    max-width: 100%;
    border-radius: 22px 22px 0 0;
    box-shadow: 0 -10px 32px rgba(22, 37, 25, 0.14);
    overscroll-behavior: contain;
    padding: 0 22px max(24px, env(safe-area-inset-bottom));
  }

  @media (max-width: 420px) {
    padding: 0 20px max(24px, env(safe-area-inset-bottom));
  }
`;

export const monthPickerHeading = css`
  margin: 0 -25px;
  padding: 20px 25px 14px;
  border-bottom: 1px solid var(--dark-line, #eef1eb);

  @media (max-width: 760px) {
    margin: 0 -22px;
    padding: 12px 22px 12px;
  }

  @media (max-width: 420px) {
    margin: 0 -20px;
    padding: 12px 20px 12px;
  }
`;

export const monthPickerHeadingRow = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 44px;

  h2 {
    margin: 0;
    font-size: 26px;
    line-height: 1.2;
    font-weight: 700;
    letter-spacing: -0.03em;
  }
`;

export const monthPickerClose = css`
  && {
    width: 44px;
    height: 44px;
    margin-right: -10px;
    font-size: 28px;
    font-weight: 400;
    line-height: 1;
    color: var(--muted);
  }
`;

export const monthFields = css`
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  margin-top: 20px;
`;

export const selectField = css`
  position: relative;
  min-width: 0;

  label {
    display: block;
    font-size: 13px;
    font-weight: 600;
    color: var(--muted);
    margin-bottom: 6px;
  }
`;

export const selectTrigger = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-height: 48px;
  height: auto;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--border);
  background: var(--dark-paper, #fafbf9);
  border-radius: 10px;
  text-align: left;
  font-size: 15px;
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

export const selectOptions = css`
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
  border: 1px solid var(--dark-line, #e0e7dc);
  border-radius: 12px;
  box-shadow:
    0 6px 12px #20332110,
    0 18px 36px #20332112;
  scrollbar-width: thin;

  [role='option'] {
    padding: 8px 10px;
    min-height: 36px;
    border-radius: 7px;
    font-size: 14px;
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
      font-size: 13px;
      color: var(--dark-positive, #4a6b30);
    }
  }

  .${optionHighlighted}, [role='option']:hover {
    background: var(--dark-soft, #e7efdc);
  }
`;
