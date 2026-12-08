import { css } from '@linaria/core';
import { iconButton } from '../ui/controls.styles.js';

export const sidePanel = css`
  background: white;
  position: fixed;
  inset: 0 auto 0 0;
  width: 100%;
  z-index: 1;
  overflow: auto;
  overscroll-behavior: contain;
  transform: translateX(100%);
  visibility: hidden;
  transition:
    transform 230ms ease,
    visibility 0s linear 230ms;
  padding: max(14px, env(safe-area-inset-top)) 24px max(24px, env(safe-area-inset-bottom));

  body.panel-open & {
    transform: translateX(0);
    visibility: visible;
    transition-delay: 0s;
  }

  @media (min-width: 761px) {
    grid-area: rail;
    align-self: start;
    margin-top: 99px;
    position: static;
    transform: none;
    transition: none;
    display: none;
    padding: 12px 20px 24px 28px;
    scrollbar-gutter: stable;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    max-height: calc(100svh - 180px);

    body.panel-open & {
      display: block;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none;
  }
`;

export const panelTop = css`
  width: min(460px, 100%);
  margin-inline: auto;
  margin-bottom: 12px;

  .${iconButton} {
    margin-left: -9px;
  }

  @media (min-width: 761px) {
    display: none;
  }
`;

export const panelContent = css`
  width: min(460px, 100%);
  margin-inline: auto;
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
`;
