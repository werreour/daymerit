import { css } from '@linaria/core';
import { icon } from '../ui/controls.styles.js';

export const monthPickerDialog = css`
  overflow: visible;
  width: min(374px, calc(100% - 38px));
  padding: 25px;
  border-radius: 20px;
  box-shadow: 0 18px 70px #1c302128;
`;

export const monthFields = css`
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  margin-top: 21px;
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
  height: 45px;
  margin: 0;
  padding: 0 12px;
  border: 1px solid #dfe6dc;
  background: #fafbf9;
  border-radius: 10px;
  text-align: left;
  font-size: 15px;
  font-weight: 550;
  color: var(--ink);

  .${icon} {
    width: 15px;
    height: 15px;
    color: #64705e;
  }

  &:hover {
    border-color: #b7c8ad;
  }

  &[aria-expanded='true'] {
    border-color: #93af7e;
    background: white;
  }
`;

export const optionHighlighted = css`
  background: #e7efdc;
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
  background: #fff;
  border: 1px solid #e0e7dc;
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
    background: #edf4e3;
    font-weight: 650;

    &::after {
      content: '✓';
      font-size: 13px;
      color: #4a6b30;
    }
  }

  .${optionHighlighted}, [role='option']:hover {
    background: #e7efdc;
  }
`;
