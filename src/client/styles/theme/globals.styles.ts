import { DESKTOP_MEDIA, MOBILE_MEDIA } from '../../../browser/styles/breakpoints.js';
import { css } from '@linaria/core';

export const globals = css`
  :global() {
    * {
      box-sizing: border-box;
      -webkit-tap-highlight-color: transparent;
    }

    body,
    h1,
    h2,
    h3,
    p,
    ul {
      margin: 0;
    }

    body {
      min-height: 100svh;
    }

    html[data-modal-open='true'] {
      overflow: hidden;
    }

    #app {
      display: contents;
    }

    a {
      color: inherit;
      text-decoration: none;
    }

    button,
    select,
    input {
      font: inherit;
      color: inherit;
    }

    button,
    a,
    [role='option'],
    [role='radio'] {
      touch-action: manipulation;
    }

    button {
      cursor: pointer;
      transition:
        transform 140ms ease,
        background-color 140ms ease,
        color 140ms ease;
    }

    button:active {
      transform: scale(0.97);
    }

    button:disabled {
      cursor: default;
      opacity: 0.5;
    }

    :root.dark button:disabled {
      opacity: 0.7;
    }

    :where(input:not([type='hidden']):not([type='radio']):not([type='range']), textarea) {
      transition:
        border-color 150ms ease,
        box-shadow 150ms ease,
        background-color 150ms ease;
      &:focus {
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--focus) 16%, transparent);
      }
    }
    :focus-visible {
      outline: 2px solid var(--focus);
      outline-offset: 3px;
    }

    :focus:not(:focus-visible),
    html[data-input='touch'] :where(button, a, summary, [role='option'], [role='radio']):focus,
    html[data-input='touch']
      :where(button, a, summary, [role='option'], [role='radio']):focus-visible {
      outline: none;
    }

    [hidden] {
      display: none !important;
    }

    :where([role='dialog'][data-sheet-open]) {
      width: min(340px, calc(100% - 38px));
      padding: 22px;
      color: inherit;
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 18px;
      box-shadow: var(--card-shadow);
    }

    @media ${MOBILE_MEDIA} {
      [data-sheet-handle] {
        touch-action: none;
        user-select: none;
      }

      :where([role='dialog'][data-sheet-open]) {
        width: 100%;
        max-width: 100%;
        max-height: 88dvh;
        border-radius: 22px 22px 0 0;
        border-left: 0;
        border-right: 0;
        border-bottom: 0;
        overscroll-behavior: contain;
        padding-bottom: max(24px, env(safe-area-inset-bottom));
        box-shadow: 0 -10px 32px rgba(22, 37, 25, 0.14);
      }
    }

    :where([role='dialog'][data-sheet-open]) h2 {
      font-size: 22px;
      letter-spacing: -0.03em;
    }

    ::view-transition-old(root) {
      animation: route-out 130ms ease-in both;
    }

    ::view-transition-new(root) {
      animation: route-in 190ms ease-out both;
    }

    body.assistant-active #assistant-screen {
      overflow-x: clip;
    }

    body.assistant-active #assistant-screen:not([data-snapshot-entry]) > * {
      animation: guide-enter 240ms cubic-bezier(0.22, 1, 0.36, 1) backwards;
    }

    :root:has(#assistant-screen[data-snapshot-entry])::view-transition-new(root) {
      animation: guide-enter 220ms cubic-bezier(0.22, 1, 0.36, 1) both;
    }

    :root:has(#connections-dialog, #first-day-guide)::view-transition-new(root) {
      animation: guide-return 220ms cubic-bezier(0.22, 1, 0.36, 1) both;
    }

    .page-leaving {
      animation: route-out 130ms ease-in both;
    }

    @media ${DESKTOP_MEDIA} {
      html {
        scrollbar-gutter: stable;
      }

      body {
        display: grid;
        grid-template-areas: 'header header' 'calendar rail';
        grid-template-columns: minmax(0, 620px) minmax(280px, 360px);
        grid-template-rows: auto 1fr;
        column-gap: 48px;
        width: min(1050px, calc(100% - 80px));
        margin-inline: auto;
      }

      body::after {
        content: '';
        grid-area: rail;
        align-self: stretch;
        justify-self: start;
        width: 0;
        margin-top: 99px;
        margin-bottom: 24px;
        border-left: 1px solid var(--line);
        pointer-events: none;
        z-index: 2;
      }
    }

    body.guide-body {
      overflow: auto;
    }

    body.assistant-active,
    body.guide-body,
    body.landing-body {
      display: block;
      width: 100%;
      margin: 0;
    }

    body.assistant-active::after,
    body.guide-body::after,
    body.landing-body::after {
      display: none;
    }

    /* A background data refresh must never stack two routed screens. */
    body.assistant-active #calendar-screen,
    body.assistant-active #side-panel {
      display: none !important;
    }

    @media (prefers-reduced-motion: reduce) {
      *,
      *::before,
      *::after,
      dialog::backdrop {
        animation: none !important;
        transition: none !important;
        scroll-behavior: auto !important;
      }

      ::view-transition-old(root),
      ::view-transition-new(root) {
        animation: none !important;
      }
    }
  }
`;
