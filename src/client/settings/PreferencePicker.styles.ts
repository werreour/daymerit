import { MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';

import { tapTransition } from '../styles/mixins/controls.js';

export const rowClass = css`
  && {
    position: relative;
    isolation: isolate;
    display: flex;
    align-items: center;
    width: 100%;
    gap: var(--space-2);
    min-height: 56px;
    padding: 10px 16px;
    border-radius: 0;
    text-align: left;
    background: transparent;
    color: var(--ink);
    font-size: var(--text-control);
    font-weight: 450;
    ${tapTransition}
    &:first-child {
      border-radius: 15px 15px 0 0;
    }
    &:last-child {
      border-radius: 0 0 15px 15px;
    }
    &:focus-visible {
      outline-offset: -3px;
    }
  }
  > span {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    flex: 1;
    gap: 3px 8px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  strong {
    color: var(--muted);
    font-weight: 500;
  }
  svg {
    width: 15px;
    flex: none;
    color: var(--muted);
  }
  &::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: inherit;
    background: var(--soft);
    opacity: 0;
    transition: opacity 140ms ease;
  }
  &:enabled:active::after {
    opacity: 1;
  }
  @media (hover: hover) {
    &:enabled:hover::after {
      opacity: 1;
    }
  }
`;

export const trigger = css`
  && {
    width: 100%;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--space-2-5);
    text-align: left;
    background: var(--dark-paper, #f6f9f4);
    color: var(--muted);
    padding: 11px 14px;
    border-radius: var(--radius-card);
    border: 1px solid var(--line);
    font-size: var(--text-small);
    font-weight: 500;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  &&[aria-disabled='true'] {
    cursor: progress;
    opacity: 0.65;
  }
  strong {
    display: block;
    font-weight: 550;
    font-size: var(--text-body);
    color: var(--ink);
    margin-top: 3px;
  }
  svg {
    flex: none;
    width: 17px;
    transition: transform 180ms ease;
  }
  &[aria-expanded='true'] svg {
    transform: rotate(180deg);
  }
  @media (hover: hover) {
    &&:hover {
      background: var(--soft);
    }
  }
`;

export const sheet = css`
  display: flex;
  flex-direction: column;
  max-height: min(88dvh, 660px);
  &:has(input) {
    height: min(80dvh, 640px);
  }
  width: min(415px, 100%);
  padding: 12px 0 14px;
  overflow: hidden;
  header {
    padding: 0 12px 8px 20px;
  }
  header div {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2-5);
  }
  h2 {
    margin: 0;
    line-height: 1.2;
    overflow-wrap: anywhere;
  }
  @media ${MOBILE_MEDIA} {
    width: 100%;
    padding-bottom: max(16px, env(safe-area-inset-bottom));
    header {
      padding-top: 2px;
    }
  }
`;

export const Search = styled.input`
  flex: none;
  margin: 2px 18px 12px;
  padding: 10px 12px;
  border-radius: var(--radius-input);
  background: var(--soft);
  border: 1px solid var(--line);
  min-height: var(--control-size);
  font-size: var(--text-body);
  &::placeholder {
    color: var(--muted);
    opacity: 1;
  }
  transition:
    border-color 150ms ease,
    box-shadow 150ms ease;
  &:focus {
    border-color: var(--focus);
    box-shadow: 0 0 0 3px var(--soft);
  }
`;

export const List = styled.div`
  position: relative;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 5px 12px;
  scroll-padding: 6px;
  border-top: 1px solid var(--line);
  button {
    display: flex;
    justify-content: space-between;
    width: 100%;
    border: 0;
    border-radius: var(--radius-input);
    padding: 12px;
    min-height: 46px;
    text-align: left;
    background: transparent;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-body);
    overflow-wrap: anywhere;
  }
  svg {
    flex: none;
  }
  button[aria-pressed='true'] {
    background: var(--action-bg);
    color: var(--selected-text);
    font-weight: 600;
  }
  @media (hover: hover) {
    button[aria-pressed='false']:hover {
      background: var(--soft);
    }
  }
  p {
    margin: 12px;
    color: var(--muted);
    text-align: center;
  }
`;
