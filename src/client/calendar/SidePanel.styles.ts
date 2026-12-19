import { DESKTOP_MEDIA, MOBILE_MEDIA, NARROW_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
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

  @media ${NARROW_MEDIA} {
    padding: 0 20px max(24px, env(safe-area-inset-bottom));
  }
`;

// Keep the sheet anchored while the activity list loads and when drilling into an entry.
export const activitySheet = css`
  height: 70dvh;
`;

export const PanelContainer = styled.section`
  display: none;

  @media ${DESKTOP_MEDIA} {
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

export const PanelMobileHeader = styled.div`
  position: sticky;
  top: 0;
  z-index: 2;
  margin: 0 -22px;
  padding: 12px 22px 12px;
  background: var(--surface);
  border-bottom: 1px solid var(--dark-line, #eef1eb);

  @media ${NARROW_MEDIA} {
    margin: 0 -20px;
    padding: 12px 20px 12px;
  }

  @media ${DESKTOP_MEDIA} {
    display: none;
  }
`;

export const PanelBackRow = styled.div`
  margin: -2px 0 4px;
`;

export const PanelBackButton = styled.button`
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  margin-left: -6px;
  padding: 6px 8px 6px 4px;
  border: 0;
  border-radius: var(--radius-small);
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: var(--text-label);
  font-weight: 550;
  line-height: 1.2;
  cursor: pointer;
  ${tapTransition}

  .${icon} {
    width: 16px;
    height: 16px;
  }
`;

export const PanelTop = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  min-height: var(--control-size);
`;

export const PanelHeaderTitle = styled.h2`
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
  align-self: flex-start;
  margin-left: auto;
`;

export const PanelMobileBody = styled.div`
  width: min(460px, 100%);
  margin-inline: auto;
  padding-top: 20px;
`;

export const FirstDayReturn = styled.button`
  display: none;

  @media ${DESKTOP_MEDIA} {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1-5);
    margin-bottom: 14px;
    padding: 6px 12px 6px 8px;
    border: 1px solid var(--dark-border, #d7e2d1);
    border-radius: var(--radius-pill);
    background: var(--dark-accent-soft, #f5f9f0);
    color: var(--dark-positive, #2f521e);
    font: inherit;
    font-size: var(--text-small);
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

export const PanelContent = styled.div`
  width: 100%;

  @media ${DESKTOP_MEDIA} {
    width: min(460px, 100%);
    margin-inline: auto;
  }
`;

export const PanelEyebrow = styled.p`
  color: var(--muted);
  font-size: var(--text-label);
  font-weight: 550;
  margin-bottom: 7px;
`;

export const PanelTitle = styled.h2`
  font-size: clamp(25px, 5vw, 33px);
  line-height: 1.12;
  font-weight: 750;
  letter-spacing: -0.05em;
  overflow-wrap: anywhere;

  @media ${DESKTOP_MEDIA} {
    font-size: 27px;
  }
`;

export const PanelNote = styled.p`
  color: var(--muted);
  margin-top: 15px;

  @media ${MOBILE_MEDIA} {
    margin-top: 8px;
    font-size: var(--text-control);
    line-height: 1.5;

    &:first-child {
      margin-top: 0;
    }
  }
`;
