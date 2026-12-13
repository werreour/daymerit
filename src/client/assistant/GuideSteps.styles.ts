import { css } from '@linaria/core';
import { cleanSummary } from '../styles/mixins/controls.js';

export const guideSteps = css`
  margin-top: 20px;
`;

export const stepNumber = css`
  position: static;
  flex: 0 0 24px;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: var(--dark-accent-soft, #f0f4eb);
  color: var(--dark-positive, #57704a);
  font-size: 12px;
  font-weight: 650;
  transition:
    background 180ms ease,
    color 180ms ease;

  @media (prefers-reduced-motion: reduce) {
    transition: none;
  }
`;

export const guideStep = css`
  border-bottom: 1px solid var(--line);
  overflow: hidden;

  &:last-child {
    border-bottom: 0;
  }

  summary {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 58px;
    outline-offset: -2px;
    padding: 12px 0;
    font-size: 14px;
    font-weight: 650;
    -webkit-tap-highlight-color: transparent;
    touch-action: manipulation;
    ${cleanSummary}

    &::after {
      content: '+';
      margin-left: auto;
      color: var(--muted);
      font-size: 20px;
      font-weight: 400;
      transition: transform 180ms ease;
    }
  }

  &[open] summary::after {
    content: '−';
    transform: none;
  }

  summary[aria-expanded='false']::after {
    content: '+';
    transform: none;
  }

  &[open] .${stepNumber} {
    background: var(--lime);
    color: var(--on-lime);
  }

  @media (prefers-reduced-motion: reduce) {
    summary::after {
      transition: none;
    }
  }
`;

export const assistantOpen = css`
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 46px;
  padding: 11px 16px;
  border-radius: 10px;
  background: var(--lime);
  font-weight: 650;
  font-size: 14px;
  color: var(--on-lime);
  text-align: center;
  transition:
    background 160ms ease,
    transform 120ms ease;

  &::after {
    content: '↗';
    flex-shrink: 0;
    margin-left: 8px;
    font-weight: 400;
  }

  &:active {
    transform: scale(0.98);
  }

  @media (hover: hover) {
    &:hover {
      background: var(--lime-hover);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none;

    &:active {
      transform: none;
    }
  }
`;

export const guideStepContent = css`
  padding: 0 0 20px 36px;
  font-size: 13px;
  line-height: 1.65;
  color: var(--muted);

  p + p {
    margin-top: 12px;
  }

  .${assistantOpen} {
    margin-top: 14px;
  }
`;

export const guideMenu = css`
  color: var(--ink);
  font-weight: 550;
`;

export const guideFields = css`
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 8px 18px;
  margin: 0 0 12px;

  dt {
    color: var(--muted);
  }

  dd {
    margin: 0;
    color: var(--ink);
    font-weight: 550;
    overflow-wrap: anywhere;
  }
`;

export const guideFieldValue = css`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
`;

export const guideFieldCopy = css`
  min-height: 36px;
  padding: 6px 12px;
  font-size: 13px;
`;

export const guidePrompt = css`
  margin: 12px 0;
  border-left: 3px solid var(--lime);
  padding: 10px 12px;
  background: var(--dark-base, #f8faf5);
  border-radius: 0 8px 8px 0;
  color: var(--ink);
`;

export const guideCodeBlock = css`
  margin: 12px 0;
  border: 1px solid var(--dark-line, #dfe7d9);
  border-radius: 10px;
  background: var(--dark-base, #f8faf5);
  overflow: hidden;

  pre {
    margin: 0;
    padding: 10px 12px;
    overflow-x: auto;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 12px;
    line-height: 1.55;
    color: var(--ink);
  }
`;

export const guideCodeHeader = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px 6px 12px;
  border-bottom: 1px solid var(--dark-line, #e7eee1);
  background: var(--dark-paper, #f2f6ed);
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
`;

export const guideCodeCopy = css`
  min-height: 30px;
  padding: 4px 10px;
  font-size: 12px;
`;
