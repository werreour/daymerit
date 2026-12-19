import { styled } from '@linaria/react';
import { css } from '@linaria/core';
import { cleanSummary } from '../styles/mixins/controls.js';
import { icon } from '../ui/controls.styles.js';

export const languageOptions = css`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);

  button {
    min-height: var(--control-size);
    background: var(--dark-paper, #f6f8f4);
    border: 1px solid var(--panel-line);
    border-radius: var(--radius-input);
    padding: 10px;
    text-align: left;
    cursor: pointer;
    font: inherit;
    color: var(--ink);
  }

  button[aria-checked='true'] {
    border-color: var(--dark-lime, #698b54);
    background: var(--action-bg);
    color: var(--dark-positive, var(--ink));
  }
`;

export const SettingsLanguage = styled.details`
  margin-top: 16px;
  padding-bottom: 0;

  summary {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-height: var(--control-size);
    font-size: var(--text-label);
    ${cleanSummary}
  }

  .${icon} {
    width: 16px;
    height: 16px;
    transition: transform 160ms ease;
  }

  &[open] .${icon} {
    transform: rotate(180deg);
  }

  .${languageOptions} {
    margin-top: 12px;
  }
`;

export const SettingsLanguageValue = styled.span`
  margin-left: auto;
  color: var(--muted);
`;
