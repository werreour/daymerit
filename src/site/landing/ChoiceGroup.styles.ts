import { styled } from '@linaria/react';
import {
  MOBILE_MEDIA,
  DESKTOP_MEDIA,
  TABLET_MEDIA,
  COMPACT_MEDIA,
} from '../../browser/styles/breakpoints.js';

export const ChoiceGroup = styled.div`
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  max-width: 100%;
  width: fit-content;
  font-weight: 600;
  letter-spacing: -0.02em;
  font-size: clamp(15px, 1.23vw, 19px);
  padding: 5px;
  border: 1px solid var(--line);
  border-radius: 100px;
  & button {
    padding: 0.68em 1.14em;
    border-radius: 60px;
    white-space: nowrap;
    line-height: 1.25;
  }
  & button[aria-pressed='true'] {
    color: var(--paper);
    background: var(--ink);
  }
  & button[aria-pressed='false']:hover {
    background: var(--line);
  }
  @media ${TABLET_MEDIA} {
    font-size: var(--text-label);
    gap: 2px;
  }
  @media ${COMPACT_MEDIA} {
    font-size: var(--text-small);
    & button {
      padding-inline: 0.68em;
    }
  }
  :root:not(.paused) &:not(.era-pick) button:active {
    transform: scale(0.94);
    transition-duration: 0.08s;
  }
  position: relative;
  isolation: isolate;
  &.sliding::before {
    content: '';
    position: absolute;
    inset: 5px auto 5px 0;
    background: var(--ink);
    border-radius: 100px;
    z-index: -1;
    pointer-events: none;
    width: var(--choice-width);
    transform: translateX(var(--choice-x));
  }
  :root:not(.paused) &.sliding:not(.era-pick)::before {
    transition:
      transform 0.26s cubic-bezier(0.27, 0.85, 0.23, 1),
      width 0.26s cubic-bezier(0.27, 0.85, 0.23, 1);
  }
  &.sliding.channels::before {
    background: var(--lime);
  }
  &.sliding button[aria-pressed='true'] {
    background: none;
  }
  &.sliding button {
    transition:
      background 0.18s,
      color 0.17s ease-out,
      transform 0.15s;
  }
  @media (forced-colors: active) {
    &.sliding button[aria-pressed='true'] {
      outline: 2px solid Highlight;
      outline-offset: -2px;
    }
  }
  @media ${DESKTOP_MEDIA} and ${TABLET_MEDIA} {
    .log &.channels button {
      padding-inline: 0.72em;
    }
  }
  @media ${MOBILE_MEDIA} {
    .log &.channels button {
      padding-inline: 0.68em;
    }
  }
  @media (max-width: 419px), ${DESKTOP_MEDIA} and (max-width: 1040px) {
    & button {
      white-space: normal;
      text-wrap: balance;
      overflow-wrap: anywhere;
      min-width: 0;
    }
    border-radius: 29px;
    &.targets button {
      min-width: 0;
    }
    &.targets button,
    &.era-pick button,
    &.scales button {
      white-space: nowrap;
    }
    &.era-pick button,
    &.scales button {
      min-width: 4.7em;
    }
  }
`;
