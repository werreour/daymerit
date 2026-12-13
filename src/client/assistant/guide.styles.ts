import { css } from '@linaria/core';

/* Assistant setup is one small, steady page, not a document. */
export const assistantScreen = css`
  grid-column: 1 / -1;
  min-height: 100dvh;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 32px 24px 48px;
  background: var(--base);

  @media (min-height: 850px) and (min-width: 761px) {
    padding-top: 64px;
  }

  @media (max-width: 420px) {
    padding: 20px 20px 32px;
  }
`;

export const assistantShell = css`
  &:lang(ja) {
    word-break: auto-phrase;
  }

  width: min(620px, 100%);
  margin: 0 auto;
`;

export const assistantHeader = css`
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px 16px;
  margin-bottom: 32px;

  @media (max-width: 420px) {
    margin-bottom: 24px;
  }
`;

export const guideBack = css`
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 0;
  padding: 8px 0;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: 14px;
  cursor: pointer;
  transition:
    background 160ms ease,
    transform 120ms ease;

  &:active {
    transform: scale(0.98);
  }

  @media (hover: hover) {
    &:hover {
      color: var(--ink);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none;

    &:active {
      transform: none;
    }
  }
`;

export const assistantBrand = css`
  font-size: 20px;
  font-weight: 750;
  letter-spacing: -0.05em;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-inline-end: auto;

  @media (max-width: 420px) {
    font-size: 17px;
    gap: 5px;
  }
`;

export const assistantHeaderRight = css`
  display: inline-flex;
  align-items: center;
  margin-inline-start: auto;
  gap: 12px;

  @media (max-width: 560px) {
    width: 100%;
    gap: 4px;
  }
`;

export const guideError = css`
  margin: 0 0 18px;
  padding: 10px 12px;
  border-radius: 9px;
  background: var(--danger-soft);
  color: var(--dark-negative, #a34632);
  font-size: 13px;
  line-height: 1.45;
`;

export const assistantTitle = css`
  font-size: 32px;
  letter-spacing: -0.045em;
  line-height: 1.15;
  margin: 0 0 10px;
  outline: none;

  @media (max-width: 420px) {
    font-size: 29px;
  }
`;

export const assistantSubtitle = css`
  color: var(--muted);
  font-size: 15px;
  line-height: 1.55;
  margin-bottom: 24px;
`;

export const assistantCard = css`
  border: 1px solid var(--dark-line, #e0e7dc);
  border-radius: 18px;
  padding: 24px;
  min-height: 422px;
  background: var(--surface);
  overflow: hidden;

  @media (max-width: 420px) {
    padding: 20px;
  }
`;

export const guideUrlLabel = css`
  display: block;
  font-size: 13px;
  color: var(--muted);
  margin-bottom: 8px;
`;

export const guideUrlRow = css`
  display: flex;
  align-items: center;
  gap: 8px;

  input {
    min-width: 0;
    width: 100%;
    padding: 11px 12px;
    border: 1px solid var(--dark-border, #e0e7dc);
    border-radius: 9px;
    background: var(--dark-base, #fafbf8);
    color: var(--ink);
    font: inherit;
    font-size: 13px;
  }
`;

export const guideCopy = css`
  flex-shrink: 0;
  white-space: nowrap;
  cursor: pointer;
  border: 0;
  border-radius: 9px;
  background: var(--dark-accent-soft, #edf3e6);
  padding: 10px 14px;
  min-height: 44px;
  font: inherit;
  font-size: 14px;
  transition:
    background 160ms ease,
    transform 120ms ease;

  &:active {
    transform: scale(0.98);
  }

  @media (hover: hover) {
    &:hover {
      background: var(--dark-selected-accent, #e2eccf);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none;

    &:active {
      transform: none;
    }
  }
`;

export const guideLocalNote = css`
  font-size: 12px;
  line-height: 1.6;
  color: var(--muted);
  margin-top: 12px;
  padding: 10px 12px;
  background: var(--dark-paper, #f4f6ef);
  border-radius: 8px;
`;

export const guidePrerequisite = css`
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--dark-muted, #425246);
  margin-top: 12px;
  padding: 9px 12px;
  background: var(--dark-paper, #f6f9f2);
  border: 1px solid var(--dark-line, #e2eadc);
  border-radius: 10px;

  svg {
    flex: 0 0 15px;
    margin-top: 2px;
    color: var(--dark-positive, #5c7c48);
  }
`;

export const assistantMore = css`
  margin-top: 18px;
  font-size: 13px;
  color: var(--muted);
  line-height: 1.6;
  border-top: 1px solid var(--line);
  padding-top: 12px;
  overflow: hidden;

  summary {
    cursor: pointer;
    min-height: 32px;
    outline-offset: -2px;
    -webkit-tap-highlight-color: transparent;
    touch-action: manipulation;
  }

  p {
    margin-top: 10px;
  }
`;

export const assistantReassurance = css`
  text-align: center;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
  padding: 18px 12px;
`;

export const assistantFooterLink = css`
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 44px;
  font-size: 13px;
  color: var(--muted);
  text-decoration: underline;
  text-underline-offset: 4px;
`;
