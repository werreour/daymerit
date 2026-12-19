import { styled } from '@linaria/react';

export const OauthTitle = styled.h2`
  margin: 0;
  font-size: 26px;
  line-height: 1.18;
  letter-spacing: -0.03em;
`;

export const OauthAppName = styled.p`
  margin: 16px 0 4px;
  font-size: var(--text-heading);
  font-weight: 680;
  line-height: 1.3;
  color: var(--ink);
  overflow-wrap: anywhere;
`;

export const OauthAccount = styled.p`
  margin: 0;
`;

export const PermissionList = styled.ul`
  margin: 16px 0 0;
  padding-left: 20px;
  line-height: 1.65;
  font-size: var(--text-label);
  color: var(--ink);
`;

export const OauthMeta = styled.div`
  display: grid;
  gap: var(--space-1-5);
  margin-top: 16px;
`;

export const OauthError = styled.p`
  margin: 16px 0 0;
  font-size: var(--text-label);
  line-height: 1.5;
`;

export const OauthApprove = styled.button`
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

export const TelegramPrompt = styled.div`
  margin-top: 16px;
  & > div {
    flex-wrap: wrap;
  }
`;

export const ApprovalForm = styled.form`
  display: grid;
  gap: var(--space-3);
  margin-top: 16px;
  & input {
    min-width: 0;
    width: 100%;
    padding: 12px;
    font: inherit;
    border-radius: var(--radius-input);
    border: 1px solid var(--dark-border, var(--line));
  }
`;
