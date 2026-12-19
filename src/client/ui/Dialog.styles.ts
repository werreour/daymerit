import { css } from '@linaria/core';
import { MOBILE_MEDIA, NARROW_MEDIA } from '../../browser/styles/breakpoints.js';
import { iconButton } from './controls.styles.js';

export const dialogSurface = css`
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
  max-height: calc(100dvh - 40px);
  --settings-padding: 28px;
  padding: var(--settings-padding);
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  box-sizing: border-box;
  scrollbar-gutter: stable;
  scroll-padding-bottom: 24px;

  @media ${MOBILE_MEDIA} {
    width: 100%;
    max-width: 100%;
    max-height: 88dvh;
    --settings-padding: 22px;
    padding: var(--settings-padding) var(--settings-padding) max(24px, env(safe-area-inset-bottom));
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

  :where(&) :where(h3) {
    margin: 24px 0 12px;
    font-size: 17px;
  }

  :where(&) :where(label) {
    display: block;
    margin: 16px 0 6px;
    font-size: var(--text-label);
    color: var(--muted);
  }

  :where(&) :where(input) {
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
    border: 1px solid var(--border);
    border-radius: var(--radius-input);
    padding: 11px 12px;
    background: var(--base);
    color: var(--ink);
    font: inherit;
  }

  :where(&) :where(button:not(.${iconButton}):not([role='radio'])) {
    min-height: var(--control-size);
    border: 0;
    border-radius: var(--radius-input);
    padding: 10px 14px;
    background: var(--control-bg);
    color: var(--ink);
    font: inherit;
    cursor: pointer;
  }

  @media ${NARROW_MEDIA} {
    --settings-padding: 20px;
  }
  @media (max-width: 360px) {
    --settings-padding: 14px;
  }
`;

export const dialogNote = css`
  color: var(--muted);
  font-size: var(--text-small);
  line-height: 1.45;
  margin: 0;
`;

export const dialogError = css`
  color: var(--danger-text);
`;
