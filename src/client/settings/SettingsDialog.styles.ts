import { css } from '@linaria/core';
import { cleanSummary, tapTransition } from '../styles/mixins/controls.js';
import { icon, iconButton, sourceLink } from '../ui/controls.styles.js';

export const settingsDialog = css`
  width: min(520px, calc(100vw - 32px));
  &:lang(ja) {
    word-break: auto-phrase;
  }
  max-height: calc(100dvh - 40px);
  padding: 28px;
  overflow: auto;
  overscroll-behavior: contain;
  box-sizing: border-box;
  scrollbar-width: thin;
  scrollbar-color: var(--dark-muted, #c3cdc2) transparent;
  scrollbar-gutter: stable;
  scroll-padding-bottom: 24px;

  @media (max-width: 760px) {
    width: 100%;
    max-width: 100%;
    max-height: 88dvh;
    padding: 22px 22px max(24px, env(safe-area-inset-bottom));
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
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 11px 12px;
    background: var(--base);
    color: var(--ink);
    font: inherit;
  }

  :where(button:not(.${iconButton}):not([role='radio'])) {
    min-height: 44px;
    border: 0;
    border-radius: 10px;
    padding: 10px 14px;
    background: var(--dark-soft, #edf2e8);
    color: var(--ink);
    font: inherit;
    cursor: pointer;
  }

  @media (max-width: 420px) {
    padding: 20px 20px max(24px, env(safe-area-inset-bottom));
  }
`;

export const stickyHeaderDialog = css`
  && {
    padding-top: 0;
  }
`;

export const settingsHeading = css`
  position: sticky;
  top: 0;
  margin: 0 -28px;
  padding: 20px 28px 14px;
  background: var(--surface);
  z-index: 2;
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
  background: var(--danger-soft);
  font-size: 13px;
  line-height: 1.45;
`;

export const settingsClose = css`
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

export const groupLabel = css`
  margin: 24px 2px 8px;
  color: var(--muted);
  font-weight: 600;
  font-size: 14px;
  line-height: 1.4;
`;

export const group = css`
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: 15px;
  background: var(--surface);
  > * + * {
    box-shadow: inset 0 1px var(--line);
  }
  fieldset + & {
    margin-top: 16px;
  }
`;

export const linkRow = css`
  && {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 52px;
    padding: 12px 14px;
    text-align: left;
    background: var(--surface);
    font-size: 15px;
    font-weight: 550;
    line-height: 1.35;
    border-radius: 13px;
    ${tapTransition}
  }
  .${icon} {
    flex: none;
    color: var(--muted);
    width: 19px;
  }
  .${icon}:last-child {
    width: 15px;
  }
  .${group} > && {
    border-radius: 0 0 14px 14px;
  }
  h3 + && {
    border: 1px solid var(--line);
  }
  @media (hover: hover) {
    &&:hover {
      background: var(--paper);
    }
  }
`;

export const rowCopy = css`
  flex: 1;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 3px 12px;
  overflow-wrap: anywhere;
  span + span {
    font-size: 14px;
    font-weight: 450;
    color: var(--muted);
  }
`;

export const settingsSection = css`
  padding: 4px 14px 14px;
`;
export const settingsNote = css`
  color: var(--muted);
  font-size: 13px;
  line-height: 1.45;
  margin: 0 0 0 31px;
`;
export const notice = css`
  border-top: 1px solid var(--line);
  padding-top: 12px;
  margin: 14px 0 0;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.5;
`;

export const connectionsLinkCard = css`
  && {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    padding: 14px;
    border: 1px solid var(--line);
    border-radius: 12px;
    background: var(--surface);
    color: var(--ink);
    text-align: left;
    ${tapTransition}
  }

  @media (hover: hover) {
    &&:hover {
      background: var(--dark-paper, #f6f9f3);
      border-color: var(--dark-border, #cdd8c6);
    }
  }

  .${icon} {
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    color: var(--muted);
  }
`;

export const connectionsLinkCopy = css`
  flex: 1;
  display: grid;
  gap: 2px;
  min-width: 0;
`;

export const connectionsLinkTitle = css`
  font-size: 15px;
  font-weight: 550;
  line-height: 1.35;
`;

export const connectionsLinkSubtitle = css`
  color: var(--muted);
  font-size: 13px;
  line-height: 1.4;
`;

export const connectionsLinkStatus = css`
  margin-top: 2px;
  color: var(--muted);
  font-size: 12px;
  font-weight: 550;
  line-height: 1.3;
`;

export const connectionsLinkActive = css`
  color: var(--positive);
`;

export const connectionsHubList = css`
  display: grid;
  gap: 10px;
  margin-top: 20px;
`;

export const languageOptions = css`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;

  button {
    min-height: 44px;
    background: var(--dark-paper, #f6f8f4);
    border: 1px solid var(--dark-line, #e2e8de);
    border-radius: 10px;
    padding: 10px;
    text-align: left;
    cursor: pointer;
    font: inherit;
    color: var(--ink);
  }

  button[aria-checked='true'] {
    border-color: var(--dark-lime, #698b54);
    background: var(--dark-accent-soft, #e6efd9);
    color: var(--dark-positive, var(--ink));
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
  && {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 12px;
    text-align: left;
    font-size: 15px;
    font-weight: 550;
    padding: 0;
    background: transparent;
  }
  svg {
    width: 19px;
    color: var(--muted);
    flex: none;
  }
  @media (hover: hover) {
    &&:hover {
      color: var(--positive);
    }
  }
`;

export const exportStatus = css`
  &:empty {
    display: none;
  }
`;

export const settingsLegal = css`
  margin-top: 8px;
  padding-top: 4px;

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
  color: var(--dark-negative, #a34632);
`;

export const dangerSection = css`
  margin-top: 6px;
  padding: 0;
`;

export const dangerDisclosure = css`
  summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    min-height: 48px;
    padding: 0 16px;
    border-radius: 10px;
    background: transparent;
    color: var(--negative);
    font-size: 14px;
    font-weight: 550;
    line-height: 1.2;
    ${cleanSummary}
    ${tapTransition}

    @media (hover: hover) {
      &:hover {
        background: var(--danger-hover);
        border-color: var(--dark-negative, #e4c1b8);
      }
    }

    .${icon} {
      width: 15px;
      height: 15px;
      flex-shrink: 0;
      transition: transform 160ms ease;
    }
  }

  &[open] summary {
    background: var(--danger-hover);
    border-color: var(--dark-negative, #e0bbb1);

    .${icon} {
      transform: rotate(180deg);
    }
  }
`;

export const dangerTitle = css`
  margin: 0;
  font-size: inherit;
  font-weight: inherit;
  line-height: inherit;
`;

export const dangerWarning = css`
  margin: 0;
  color: var(--muted);
  font-size: 13.5px;
  line-height: 1.5;
`;

export const deleteAccountForm = css`
  display: grid;
  gap: 12px;
  margin-top: 10px;
  padding: 14px;
  border: 1px solid var(--danger-line);
  border-radius: 10px;
  background: var(--dark-danger-soft, #fdf8f7);

  label {
    margin: 0;
    color: var(--ink);
    line-height: 1.5;
  }

  input {
    border-color: var(--dark-negative, #e5cec8);
    min-height: 44px;
  }

  strong {
    font-weight: 650;
    color: var(--dark-negative, #8f3926);
    user-select: all;
  }
`;

export const dangerButton = css`
  && {
    width: 100%;
    min-height: 46px;
    background: var(--danger-action);
    color: var(--on-danger);
    font-weight: 600;
  }

  @media (hover: hover) {
    &&:hover:not(:disabled) {
      background: var(--danger-action-hover);
    }
  }

  &&:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
`;
