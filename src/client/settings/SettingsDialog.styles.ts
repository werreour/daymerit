import { css } from '@linaria/core';
import { cleanSummary } from '../styles/mixins/controls.js';
import { icon, iconButton, sourceLink } from '../ui/controls.styles.js';

export const settingsDialog = css`
  width: min(520px, calc(100vw - 32px));
  max-height: calc(100dvh - 40px);
  padding: 28px;
  overflow: auto;
  overscroll-behavior: contain;
  box-sizing: border-box;
  scrollbar-width: thin;
  scrollbar-color: #c3cdc2 transparent;
  scrollbar-gutter: stable;
  scroll-padding-bottom: 24px;

  &.closing {
    animation: dialog-disappear 160ms ease-in both;
    pointer-events: none;
  }

  &.closing::backdrop {
    animation: backdrop-disappear 160ms ease-in both;
  }

  :where(h3) {
    margin: 24px 0 12px;
    font-size: 17px;
  }

  :where(label) {
    display: block;
    margin: 16px 0 6px;
    font-size: 14px;
    color: var(--muted);
  }

  :where(input) {
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
    border: 1px solid #dfe6dc;
    border-radius: 10px;
    padding: 11px 12px;
    background: #fff;
    color: var(--ink);
    font: inherit;
  }

  :where(button:not(.${iconButton}):not([role='radio'])) {
    min-height: 44px;
    border: 0;
    border-radius: 10px;
    padding: 10px 14px;
    background: #edf2e8;
    color: var(--ink);
    font: inherit;
    cursor: pointer;
  }

  @media (max-width: 420px) {
    padding: 20px;
  }
`;

export const settingsHeading = css`
  position: sticky;
  top: -28px;
  padding: 12px 0;
  margin-top: -12px;
  background: white;
  z-index: 1;
  border-bottom: 1px solid #eef1eb;

  @media (max-width: 420px) {
    top: -20px;
  }
`;

export const settingsHeadingRow = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;

  h2 {
    margin: 0;
    font-size: 26px;
  }
`;

export const settingsErrorBanner = css`
  margin: 10px 0 0;
  padding: 10px 12px;
  border-radius: 9px;
  background: #fdf3f1;
  font-size: 13px;
  line-height: 1.45;
`;

export const settingsClose = css`
  margin-right: -12px;
`;

export const settingsSection = css`
  display: grid;
  gap: 12px;
  margin-top: 28px;

  > h3 {
    margin: 0;
  }

  > h3:not(:first-child) {
    margin-top: 16px;
  }
`;

export const settingsNote = css`
  color: var(--muted);
  font-size: 14px;
  line-height: 1.55;
`;

export const languageOptions = css`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;

  button {
    min-height: 44px;
    background: #f6f8f4;
    border: 1px solid #e2e8de;
    border-radius: 10px;
    padding: 10px;
    text-align: left;
    cursor: pointer;
    font: inherit;
    color: var(--ink);
  }

  button[aria-checked='true'] {
    border-color: #698b54;
    background: #e6efd9;
  }
`;

export const settingsLanguage = css`
  margin-top: 16px;
  padding-bottom: 0;

  summary {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 44px;
    font-size: 14px;
    ${cleanSummary}
  }

  .${icon} {
    width: 16px;
    height: 16px;
    transition: transform 160ms ease;
  }

  &[open] .${icon} {
    transform: rotate(180deg);
  }

  .${languageOptions} {
    margin-top: 12px;
  }
`;

export const settingsLanguageValue = css`
  margin-left: auto;
  color: var(--muted);
`;

export const dataExportButton = css`
  width: 100%;
  min-height: 48px;
`;

export const exportStatus = css`
  &:empty {
    display: none;
  }
`;

export const settingsLegal = css`
  margin-top: 20px;
  padding-top: 12px;
  border-top: 1px solid var(--line);

  a {
    text-decoration: underline;
    text-decoration-color: var(--line);
  }
`;

export const settingsFooter = css`
  margin-top: 0;
  padding-top: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  column-gap: 16px;
  font-size: 13px;

  .${sourceLink} {
    margin-top: 0;
    min-height: 44px;
  }
`;

export const signOutButton = css`
  width: 100%;
  margin-top: 12px;
`;

export const settingsError = css`
  color: #a34632;
`;

export const dangerSection = css`
  padding-top: 20px;
  border-top: 1px solid #eed6d0;

  > h3 {
    color: #8f3926;
  }
`;

export const dangerDisclosure = css`
  summary {
    display: flex;
    align-items: center;
    min-height: 44px;
    cursor: pointer;
    color: #a34632;
    font-size: 14px;
    font-weight: 550;
    text-decoration: underline;
    text-underline-offset: 4px;
  }
`;

export const deleteAccountForm = css`
  display: grid;
  gap: 10px;
  margin-top: 12px;
  padding: 14px;
  border: 1px solid #eed6d0;
  border-radius: 10px;
  background: #fdf8f7;

  label {
    margin: 0;
    color: var(--ink);
  }

  strong {
    font-weight: 650;
    user-select: all;
  }
`;

export const dangerButton = css`
  width: 100%;
  min-height: 48px;
  background: #a34632 !important;
  color: #fff !important;
  font-weight: 600;

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
`;
