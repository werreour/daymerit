import { css } from '@linaria/core';
import { tapTransition } from '../styles/mixins/controls.js';
import { icon } from '../ui/controls.styles.js';

export const sidePanelDialog = css`
  max-height: 88dvh;
  padding: 0 22px max(24px, env(safe-area-inset-bottom));
  overflow: auto;
  overscroll-behavior: contain;
  box-sizing: border-box;
  border: 0;

  @media (max-width: 420px) {
    padding: 0 20px max(24px, env(safe-area-inset-bottom));
  }
`;

// Keep the sheet anchored while the activity list loads and when drilling into an entry.
export const activitySheet = css`
  height: 70dvh;
`;

export const sidePanel = css`
  display: none;

  @media (min-width: 761px) {
    background: var(--base);
    grid-area: rail;
    align-self: start;
    margin-top: 99px;
    padding: 12px 20px 24px 28px;
    overflow: auto;
    overscroll-behavior: contain;
    scrollbar-gutter: stable;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    max-height: calc(100svh - 180px);

    body.panel-open & {
      display: block;
    }
  }
`;

export const panelMobileHeader = css`
  position: sticky;
  top: 0;
  z-index: 2;
  margin: 0 -22px;
  padding: 12px 22px 12px;
  background: var(--surface);
  border-bottom: 1px solid var(--dark-line, #eef1eb);

  @media (max-width: 420px) {
    margin: 0 -20px;
    padding: 12px 20px 12px;
  }

  @media (min-width: 761px) {
    display: none;
  }
`;

export const panelBackRow = css`
  margin: -2px 0 4px;
`;

export const panelBackButton = css`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: -6px;
  padding: 6px 8px 6px 4px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 14px;
  font-weight: 550;
  line-height: 1.2;
  cursor: pointer;
  ${tapTransition}

  .${icon} {
    width: 16px;
    height: 16px;
  }
`;

export const panelTop = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 44px;
`;

export const panelHeaderTitle = css`
  margin: 0;
  min-width: 0;
  flex: 1;
  font-size: 26px;
  line-height: 1.2;
  font-weight: 700;
  letter-spacing: -0.03em;
  overflow-wrap: break-word;
`;

export const panelClose = css`
  && {
    align-self: flex-start;
    width: 44px;
    height: 44px;
    margin-left: auto;
    margin-right: -10px;
    font-size: 28px;
    font-weight: 400;
    line-height: 1;
    color: var(--muted);
  }
`;

export const panelMobileBody = css`
  width: min(460px, 100%);
  margin-inline: auto;
  padding-top: 20px;
`;

export const firstDayReturn = css`
  display: none;

  @media (min-width: 761px) {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 14px;
    padding: 6px 12px 6px 8px;
    border: 1px solid var(--dark-border, #d7e2d1);
    border-radius: 999px;
    background: var(--dark-accent-soft, #f5f9f0);
    color: var(--dark-positive, #2f521e);
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    ${tapTransition}

    .${icon} {
      width: 15px;
      height: 15px;
    }

    &:hover {
      background: var(--dark-soft, #eaf3df);
      border-color: var(--dark-focus, #b8cca9);
    }
  }
`;

export const panelContent = css`
  width: 100%;

  @media (min-width: 761px) {
    width: min(460px, 100%);
    margin-inline: auto;
  }
`;

export const panelEyebrow = css`
  color: var(--muted);
  font-size: 14px;
  font-weight: 550;
  margin-bottom: 7px;
`;

export const panelTitle = css`
  font-size: clamp(25px, 5vw, 33px);
  line-height: 1.12;
  font-weight: 750;
  letter-spacing: -0.05em;
  overflow-wrap: anywhere;

  @media (min-width: 761px) {
    font-size: 27px;
  }
`;

export const panelNote = css`
  color: var(--muted);
  margin-top: 15px;

  @media (max-width: 760px) {
    margin-top: 8px;
    font-size: 15px;
    line-height: 1.5;

    &:first-child {
      margin-top: 0;
    }
  }
`;
