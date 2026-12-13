import { css } from '@linaria/core';
import { icon, iconButton, wordmark } from '../ui/controls.styles.js';

export const calendarScreen = css`
  @media (min-width: 761px) {
    display: contents;
  }
`;

export const topbar = css`
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 65px;
  width: min(var(--widget-width), calc(100% - 64px));
  margin-inline: auto;

  @media (min-width: 761px) {
    grid-area: header;
    width: 100%;
    padding: 18px 0;
    border-bottom: 1px solid var(--line);
  }

  @media (max-width: 460px) {
    &:has(#first-day-replay) {
      width: calc(100% - 32px);
      .${iconButton} {
        width: clamp(30px, calc((100vw - 158px) / 6), 42px);
      }
    }
  }

  @media (max-width: 350px) {
    width: calc(100% - 46px);

    .${wordmark} {
      gap: 6px;
      font-size: 19px;
    }
  }
`;

/* Account and utility controls stay outside the calendar silhouette. */
export const topbarActions = css`
  display: flex;
  align-items: center;
  flex: none;
  gap: 4px;
  margin-left: auto;

  @media (max-width: 760px) {
    gap: 2px;
  }

  @media (max-width: 400px) {
    gap: 0;

    .${iconButton} {
      width: 38px;
    }
  }

  @media (max-width: 350px) {
    .${iconButton} {
      width: 32px;
    }

    .${icon} {
      width: 19px;
      height: 19px;
    }
  }
`;

/* Keep transient refresh failures separate from the sign-in screen and layout. */
export const syncStatus = css`
  position: fixed;
  bottom: max(20px, env(safe-area-inset-bottom));
  left: 50%;
  transform: translateX(-50%);
  z-index: 8;
  display: flex;
  align-items: center;
  gap: 16px;
  width: max-content;
  max-width: calc(100vw - 32px);
  padding: 12px 16px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  box-shadow: 0 4px 20px rgb(25 37 29 / 12%);
  font-size: 14px;

  button {
    white-space: nowrap;
  }
`;

export const calendarArea = css`
  display: grid;
  place-items: start center;
  padding: clamp(36px, 8vh, 68px) 32px 60px;

  @media (min-width: 761px) {
    grid-area: calendar;
    place-items: start stretch;
    min-width: 0;
    padding: 60px 0;
  }

  @media (max-width: 760px) {
    padding-left: 52px;
    padding-right: 24px;
  }

  @media (max-width: 350px) {
    padding-left: 48px;
    padding-right: 20px;
  }
`;

export const calendarWidget = css`
  position: relative;
  isolation: isolate;
  width: min(var(--widget-width), 100%);
  min-width: 0;
  filter: none;

  @media (min-width: 761px) {
    width: 100%;
  }
`;

/* A single outline supplies the card surface. All controls sit above it. */
export const calendarShape = css`
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
  z-index: -1;
  pointer-events: none;
  filter: drop-shadow(0 2px 3px #25352412) drop-shadow(0 9px 14px #25352414);

  path {
    fill: var(--surface);
    stroke: var(--dark-line, #e2e8de);
    stroke-width: 0.8px;
  }
`;

export const plannerBookmarks = css`
  display: flex;
  padding-left: 13px;
  gap: 5px;

  @media (min-width: 761px) {
    padding-left: 18px;
  }

  @media (max-width: 760px) {
    padding-left: 15px;
  }
`;

export const plannerBookmark = css`
  position: relative;
  z-index: auto;
  margin-bottom: -5px;
  min-width: 70px;
  padding: 8px 13px 10px;
  border: 0;
  border-radius: 9px 9px 0 0;
  background: transparent;
  box-shadow: none;
  color: var(--muted);
  font-size: 13px;
  font-weight: 650;
  text-align: center;
  transition: color 140ms ease;

  &:hover,
  &[aria-current] {
    background: transparent;
    color: var(--dark-positive, #355a23);
  }

  &:active {
    color: var(--dark-positive, #355a23);
  }

  @media (hover: hover) {
    &:hover {
      text-decoration: underline;
      text-underline-offset: 3px;
    }
  }

  @media (min-width: 761px) {
    min-width: 90px;
  }

  @media (max-width: 760px) {
    min-width: 76px;
    padding-top: 7px;
    padding-bottom: 15px;
    border-radius: 8px 8px 0 0;
  }
`;

export const calendarHead = css`
  border: 0;
  background: transparent;
  min-height: 64px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 3px;
  padding: 8px 10px 8px 13px;
  border-radius: 12px 12px 0 0;

  h1 {
    min-width: 0;
    font: inherit;
  }

  @media (min-width: 761px) {
    min-height: 91px;
    padding: 14px 18px 14px 24px;
  }
`;

export const rangePicker = css`
  border: 0;
  padding: 4px 0;
  border-radius: 5px;
  background: transparent;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: 5px;
  text-align: left;
  min-height: 42px;
  align-content: center;
  font-size: clamp(15px, 4.65vw, 21px);
  font-weight: 750;
  line-height: 1.15;
  letter-spacing: -0.04em;

  &:hover #range {
    text-decoration: underline;
    text-underline-offset: 4px;
  }

  @media (min-width: 761px) {
    column-gap: 8px;
    font-size: clamp(24px, 3vw, 35px);
    letter-spacing: -0.05em;
  }
`;

export const rangeLabel = css`
  white-space: nowrap;
`;

export const rangeYear = css`
  color: var(--muted);
  font-weight: 460;

  &:empty {
    display: none;
  }
`;

export const pickerChevron = css`
  width: 14px;
  height: 14px;
  flex: none;
  align-self: center;

  @media (min-width: 761px) {
    width: 16px;
    height: 16px;
  }
`;

export const navigator = css`
  display: flex;
  flex: none;

  .${iconButton} {
    width: 36px;
    height: 42px;
  }

  .${icon} {
    width: 18px;
    height: 18px;
  }

  @media (min-width: 761px) {
    .${iconButton} {
      width: 40px;
    }
  }

  @media (max-width: 350px) {
    .${iconButton} {
      width: 28px;
    }
  }
`;

export const dates = css`
  border: 0;
  background: transparent;
  min-height: 90px;
  border-radius: 0 0 12px 12px;
  box-shadow: none;
  padding: 0 11px 16px;

  @media (min-width: 761px) {
    padding: 0 20px 20px;
  }

  @media (max-width: 350px) {
    padding-inline: 8px;
  }
`;

export const previewCalendar = css`
  display: contents;

  &::before {
    content: '';
    position: fixed;
    inset: 0;
    z-index: 3;
    background: var(--scrim);
    pointer-events: none;
  }

  &:is([data-preview='month'], [data-preview='week'], [data-preview='day']) {
    /* Two veils keep the calendar lighter than the surrounding page. */
    &::before {
      background: var(--dark-calendar-scrim, rgb(20 31 22 / 35%));
    }

    .${calendarWidget} {
      z-index: 4;

      &::after {
        content: '';
        position: fixed;
        inset: 0;
        z-index: 1;
        background: var(--dark-panel-scrim, rgb(20 31 22 / 20%));
        backdrop-filter: blur(0.6px);
        pointer-events: none;
      }
    }
  }

  &[data-preview='week'] .week-bookmark[aria-current],
  &[data-preview='month'] .planner-bookmark[aria-current],
  &[data-preview='day'] [aria-current='date'] {
    z-index: 2;
    background: var(--dark-soft, #fff);
    outline: 1px solid var(--dark-focus, #819478);
    box-shadow: none;
    animation: none;
  }

  &[data-preview='day'] [aria-current='date'] {
    background: var(--dark-lime, #fff);
  }

  @media (max-width: 760px) {
    .${topbar} {
      display: none;
    }
    &:is([data-preview='rubric'], [data-preview='connections']) .${calendarArea} {
      display: none;
    }
    .${calendarArea} {
      padding-block: 22px 10px;
    }
  }
`;
