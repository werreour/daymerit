import { css } from '@linaria/core';
import { mcpSettingsSection } from './SettingsMcpSection.styles.js';

/* Account for the URL row's padded touch target when spacing the next heading. */
export const accountSettingsSection = css`
  .${mcpSettingsSection} + & {
    margin-top: 16px;
  }
`;

export const settingsEmailLink = css`
  summary {
    display: flex;
    align-items: center;
    min-height: 44px;
    cursor: pointer;
    color: var(--muted);
    font-size: 14px;
    text-decoration: underline;
    text-underline-offset: 4px;
  }

  form {
    margin-top: 12px;
  }
`;

export const addEmailForm = css`
  display: grid;
  gap: 8px;

  label {
    margin: 0;
  }

  button {
    margin-top: 8px;
  }
`;

export const linkedAccount = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 0;
  border-bottom: 1px solid var(--line);

  small {
    display: block;
    color: var(--muted);
    font-size: 12px;
    margin-top: 4px;
  }

  &:last-of-type {
    border-bottom: 0;
  }
`;

export const telegramPendingLink = css`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 100%;
  min-height: 44px;
  padding: 10px 14px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: #f3f6f0;
  color: var(--ink);
  font-size: 14px;
  font-weight: 550;
  text-decoration: none;

  &::before {
    content: '';
    width: 12px;
    height: 12px;
    margin-right: 10px;
    border: 2px solid #d5dfcc;
    border-top-color: #486b40;
    border-radius: 50%;
    animation: settings-tg-waiting 900ms linear infinite;
  }

  @keyframes settings-tg-waiting {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    &::before {
      animation: none;
    }
  }
`;
