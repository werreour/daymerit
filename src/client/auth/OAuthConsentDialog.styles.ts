import { css } from '@linaria/core';

export const oauthTitle = css`
  margin: 0;
  font-size: 26px;
  line-height: 1.18;
  letter-spacing: -0.03em;
`;

export const oauthAppName = css`
  margin: 16px 0 4px;
  font-size: 18px;
  font-weight: 680;
  line-height: 1.3;
  color: var(--ink);
  overflow-wrap: anywhere;
`;

export const oauthAccount = css`
  margin: 0;
`;

export const permissionList = css`
  margin: 16px 0 0;
  padding-left: 20px;
  line-height: 1.65;
  font-size: 14px;
  color: var(--ink);
`;

export const oauthMeta = css`
  display: grid;
  gap: 6px;
  margin-top: 16px;
`;

export const oauthError = css`
  margin: 16px 0 0;
  font-size: 14px;
  line-height: 1.5;
`;

export const oauthApprove = css`
  &:enabled {
    background: var(--lime);
    color: var(--on-lime);
  }

  &:disabled {
    background: var(--soft);
    color: var(--muted);
    cursor: not-allowed;
  }
`;

export const telegramPrompt = css`
  margin-top: 16px;
  & > div {
    flex-wrap: wrap;
  }
`;

export const approvalForm = css`
  display: grid;
  gap: 12px;
  margin-top: 16px;
  & input {
    min-width: 0;
    width: 100%;
    padding: 12px;
    font: inherit;
    border-radius: 10px;
    border: 1px solid var(--dark-border, var(--line));
  }
`;
