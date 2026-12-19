import { CopyButton } from '../ui/CopyButton.js';
import { DESKTOP_MEDIA, NARROW_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';

/* Assistant setup is one small, steady page, not a document. */
export const AssistantLayout = styled.section`
  grid-column: 1 / -1;
  min-height: 100dvh;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 32px 24px 48px;
  background: var(--base);

  @media (min-height: 850px) and ${DESKTOP_MEDIA} {
    padding-top: 64px;
  }

  @media ${NARROW_MEDIA} {
    padding: 20px 20px 32px;
  }
`;

export const AssistantShell = styled.div`
  &:lang(ja) {
    word-break: auto-phrase;
  }

  width: min(620px, 100%);
  margin: 0 auto;
`;

export const AssistantHeader = styled.header`
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px 16px;
  margin-bottom: 32px;

  @media ${NARROW_MEDIA} {
    margin-bottom: 24px;
  }
`;

export const GuideBack = styled.button`
  min-height: var(--control-size);
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
  border: 0;
  padding: 8px 0;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: var(--text-label);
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

export const AssistantBrand = styled.span`
  font-size: 20px;
  font-weight: 750;
  letter-spacing: -0.05em;
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  margin-inline-end: auto;

  @media ${NARROW_MEDIA} {
    font-size: 17px;
    gap: 5px;
  }
`;

export const AssistantHeaderRight = styled.div`
  display: inline-flex;
  align-items: center;
  margin-inline-start: auto;
  gap: var(--space-3);

  @media (max-width: 560px) {
    width: 100%;
    gap: var(--space-1);
  }
`;

export const GuideError = styled.p`
  margin: 0 0 18px;
  padding: 10px 12px;
  border-radius: var(--radius-button);
  background: var(--danger-soft);
  color: var(--danger-text);
  font-size: var(--text-small);
  line-height: 1.45;
`;

export const AssistantTitle = styled.h1`
  font-size: 32px;
  letter-spacing: -0.045em;
  line-height: 1.15;
  margin: 0 0 10px;
  outline: none;

  @media ${NARROW_MEDIA} {
    font-size: 29px;
  }
`;

export const AssistantSubtitle = styled.p`
  color: var(--muted);
  font-size: var(--text-control);
  line-height: 1.55;
  margin-bottom: 24px;
`;

export const GuideCard = styled.section`
  border: 1px solid var(--control-line);
  border-radius: 18px;
  padding: 24px;
  min-height: 422px;
  background: var(--surface);
  overflow: hidden;

  @media ${NARROW_MEDIA} {
    padding: 20px;
  }
`;

export const GuideUrlLabel = styled.label`
  display: block;
  font-size: var(--text-small);
  color: var(--muted);
  margin-bottom: 8px;
`;

export const GuideUrlRow = styled.div`
  display: flex;
  align-items: center;
  gap: var(--space-2);

  input {
    min-width: 0;
    width: 100%;
    padding: 11px 12px;
    border: 1px solid var(--dark-border, #e0e7dc);
    border-radius: var(--radius-button);
    background: var(--dark-base, #fafbf8);
    color: var(--ink);
    font: inherit;
    font-size: var(--text-small);
  }
`;

export const GuideCopy = styled(CopyButton)`
  flex-shrink: 0;
  white-space: nowrap;
  cursor: pointer;
  border: 0;
  border-radius: var(--radius-button);
  background: var(--dark-accent-soft, #edf3e6);
  padding: 10px 14px;
  min-height: var(--control-size);
  font: inherit;
  font-size: var(--text-label);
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

export const GuideLocalNote = styled.p`
  font-size: var(--text-caption);
  line-height: 1.6;
  color: var(--muted);
  margin-top: 12px;
  padding: 10px 12px;
  background: var(--row-hover);
  border-radius: var(--radius-small);
`;

export const GuidePrerequisite = styled.p`
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--dark-muted, #425246);
  margin-top: 12px;
  padding: 9px 12px;
  background: var(--dark-paper, #f6f9f2);
  border: 1px solid var(--dark-line, #e2eadc);
  border-radius: var(--radius-input);

  svg {
    flex: 0 0 15px;
    margin-top: 2px;
    color: var(--dark-positive, #5c7c48);
  }
`;

export const assistantMore = css`
  margin-top: 18px;
  font-size: var(--text-small);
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

export const AssistantReassurance = styled.p`
  text-align: center;
  color: var(--muted);
  font-size: var(--text-caption);
  line-height: 1.6;
  padding: 18px 12px;
`;

export const AssistantFooterLink = styled.a`
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: var(--control-size);
  font-size: var(--text-small);
  color: var(--muted);
  text-decoration: underline;
  text-underline-offset: 4px;
`;
