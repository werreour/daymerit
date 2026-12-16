import { css } from '@linaria/core';
import { cleanSummary, tapTransition } from '../styles/mixins/controls.js';
import { icon, iconButton, sourceLink } from '../ui/controls.styles.js';

export const settingsDialog = css`
  width: min(520px, calc(100vw - 32px));
  &:lang(ja) {
    word-break: auto-phrase;
  }
  /* Let the palette switch in one paint while taps and the theme slider still move. */
  &&& :is(button, input, summary) {
    transition-property: transform;
  }
  --settings-bg: #f3f5f0;
  :root.dark & {
    --settings-bg: var(--base);
  }
  background: var(--settings-bg);
  height: min(810px, calc(100dvh - 40px));
  max-height: calc(100dvh - 40px);
  padding: 28px;
  overflow-y: auto;
  overflow-x: hidden;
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

  @media (prefers-reduced-motion: no-preference) {
    @supports (interpolate-size: allow-keywords) and selector(details::details-content) {
      details::details-content {
        interpolate-size: allow-keywords;
        height: 0;
        opacity: 0;
        overflow: clip;
        transition:
          height 210ms cubic-bezier(0.22, 1, 0.36, 1),
          opacity 160ms ease,
          content-visibility 210ms allow-discrete;
      }
      details[open]::details-content {
        height: auto;
        opacity: 1;
      }
    }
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
  background: var(--settings-bg);
  z-index: 2;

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
    flex: 1;
    overflow-wrap: anywhere;
    line-height: 1.15;
    margin: 0;
    font-size: 26px;
  }
`;

export const back = css`
  && {
    width: 44px;
    height: 44px;
    margin-left: -12px;
    flex: none;
    color: var(--positive);
    background: transparent;
  }
  svg {
    width: 24px;
    height: 24px;
  }
  + h2 {
    font-size: 21px;
  }
`;

export const index = css`
  fieldset:first-child {
    margin-top: 6px;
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
  margin: 24px 0 8px;
  color: var(--muted);
  font-weight: 600;
  font-size: 14px;
  line-height: 1.4;
`;

export const group = css`
  min-width: 0;
  border-radius: 15px;
  background: var(--surface);
  > * + * {
    position: relative;
    &::before {
      position: absolute;
      content: '';
      height: 1px;
      background: var(--line);
      inset: 0 15px auto 46px;
    }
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
    font-size: 16px;
    font-weight: 520;
    line-height: 1.35;
    border-radius: 13px;
    ${tapTransition}
  }
  .${icon} {
    flex: none;
    width: 20px;
    color: var(--positive);
  }
  .${icon}:last-child {
    color: var(--muted);
    width: 15px;
  }
  .${group} > && {
    border-radius: 0;
    &:first-child {
      border-radius: 14px 14px 0 0;
    }
    &:last-child {
      border-radius: 0 0 14px 14px;
    }
    &:focus-visible {
      outline-offset: -3px;
    }
  }
  h3 + && {
    background: var(--surface);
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
  display: grid;
  gap: 3px;
  overflow-wrap: anywhere;
  span + span {
    font-size: 13px;
    line-height: 1.4;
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
  margin: 10px 0 0;
  color: var(--muted);
  font-size: 12px;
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
  margin-top: 12px;
  background: var(--surface);
  border-radius: 15px;
  > button.${connectionsLinkCard} {
    border: none;
    border-radius: 15px;
    position: relative;
    overflow-wrap: anywhere;
    &:focus-visible {
      outline-offset: -3px;
    }
    + button::before {
      position: absolute;
      content: '';
      height: 1px;
      background: var(--line);
      inset: 0 14px auto;
    }
  }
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
    font-size: 16px;
    font-weight: 520;
    padding: 12px 14px;
    ${tapTransition}
    background: transparent;
  }
  svg {
    width: 20px;
    color: var(--positive);
    flex: none;
  }
  @media (hover: hover) {
    &&:hover {
      color: var(--positive);
    }
  }
`;

export const exportStatus = css`
  margin: 0 14px 12px 45px;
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
  margin-top: 16px;
  padding: 0;
  background: var(--surface);
  border-radius: 12px;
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
