import { DESKTOP_MEDIA, MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';
import { icon, iconButton, wordmark } from '../ui/controls.styles.js';

export const CalendarLayout = styled.div`
  @media ${DESKTOP_MEDIA} {
    display: contents;
  }
`;

export const topbar = css`
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-height: 65px;
  width: min(var(--widget-width), calc(100% - 64px));
  margin-inline: auto;

  @media ${DESKTOP_MEDIA} {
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
      gap: var(--space-1-5);
      font-size: 19px;
    }
  }
`;

/* Account and utility controls stay outside the calendar silhouette. */
export const TopbarActions = styled.div`
  display: flex;
  align-items: center;
  flex: none;
  gap: var(--space-1);
  margin-left: auto;

  @media ${MOBILE_MEDIA} {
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
export const SyncStatus = styled.div`
  position: fixed;
  bottom: max(20px, env(safe-area-inset-bottom));
  left: 50%;
  transform: translateX(-50%);
  z-index: 8;
  display: flex;
  align-items: center;
  gap: var(--space-4);
  width: max-content;
  max-width: calc(100vw - 32px);
  padding: 12px 16px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  box-shadow: 0 4px 20px rgb(25 37 29 / 12%);
  font-size: var(--text-label);

  button {
    white-space: nowrap;
  }
`;

export const calendarArea = css`
  display: grid;
  place-items: start center;
  padding: clamp(36px, 8vh, 68px) 32px 60px;

  @media ${DESKTOP_MEDIA} {
    grid-area: calendar;
    place-items: start stretch;
    min-width: 0;
    padding: 60px 0;
  }

  @media ${MOBILE_MEDIA} {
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

  @media ${DESKTOP_MEDIA} {
    width: 100%;
  }
`;

/* A single outline supplies the card surface. All controls sit above it. */
export const CalendarShape = styled.svg`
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
    stroke: var(--panel-line);
    stroke-width: 0.8px;
  }
`;

export const PlannerBookmarks = styled.nav`
  display: flex;
  padding-left: 13px;
  gap: 5px;

  @media ${DESKTOP_MEDIA} {
    padding-left: 18px;
  }

  @media ${MOBILE_MEDIA} {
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
  font-size: var(--text-small);
  font-weight: 650;
  text-align: center;
  transition: color 140ms ease;

  &:hover,
  &[aria-current] {
    background: transparent;
    color: var(--action-text);
  }

  &:active {
    color: var(--action-text);
  }

  @media (hover: hover) {
    &:hover {
      text-decoration: underline;
      text-underline-offset: 3px;
    }
  }

  @media ${DESKTOP_MEDIA} {
    min-width: 90px;
  }

  @media ${MOBILE_MEDIA} {
    min-width: 76px;
    padding-top: 7px;
    padding-bottom: 15px;
    border-radius: 8px 8px 0 0;
  }
`;

export const CalendarToolbar = styled.div`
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

  @media ${DESKTOP_MEDIA} {
    min-height: 91px;
    padding: 14px 18px 14px 24px;
  }
`;

export const RangePicker = styled.button`
  border: 0;
  padding: 4px 0;
  border-radius: 5px;
  background: transparent;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: 5px;
  text-align: left;
  min-height: var(--icon-button-size);
  align-content: center;
  font-size: clamp(15px, 4.65vw, 21px);
  font-weight: 750;
  line-height: 1.15;
  letter-spacing: -0.04em;

  &:hover #range {
    text-decoration: underline;
    text-underline-offset: 4px;
  }

  @media ${DESKTOP_MEDIA} {
    column-gap: var(--space-2);
    font-size: clamp(24px, 3vw, 35px);
    letter-spacing: -0.05em;
  }
`;

export const RangeLabel = styled.span`
  white-space: nowrap;
`;

export const rangeYear = css`
  color: var(--muted);
  font-weight: 460;

  &:empty {
    display: none;
  }
`;

export const PickerChevron = styled.svg`
  width: 14px;
  height: 14px;
  flex: none;
  align-self: center;

  @media ${DESKTOP_MEDIA} {
    width: 16px;
    height: 16px;
  }
`;

export const Navigator = styled.div`
  display: flex;
  flex: none;

  .${iconButton} {
    width: 36px;
    height: var(--icon-button-size);
  }

  .${icon} {
    width: 18px;
    height: 18px;
  }

  @media ${DESKTOP_MEDIA} {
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

export const Dates = styled.div`
  border: 0;
  background: transparent;
  min-height: 90px;
  border-radius: 0 0 12px 12px;
  box-shadow: none;
  padding: 0 11px 16px;

  @media ${DESKTOP_MEDIA} {
    padding: 0 20px 20px;
  }

  @media (max-width: 350px) {
    padding-inline: 8px;
  }
`;

export const PreviewCalendar = styled.div`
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

  @media ${MOBILE_MEDIA} {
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
