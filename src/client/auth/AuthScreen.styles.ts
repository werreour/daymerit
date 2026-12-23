import { PrimaryButton } from '../ui/controls.styles.js';
import { NARROW_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';

export const ConnectionState = styled.section`
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  align-items: center;
  gap: var(--space-4);
  background: var(--base);
  z-index: 5;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: clamp(24px, 8vh, 80px) 24px max(24px, env(safe-area-inset-bottom));

  @media ${NARROW_MEDIA} {
    padding-top: 24px;
  }
`;

export const AuthCard = styled.div`
  width: min(360px, 100%);
  margin: 0 auto;
  text-align: left;

  h1 {
    font-size: 30px;
    line-height: 1.15;
    letter-spacing: -0.04em;
    margin: 0 0 24px;
  }
`;

/* A single header anchors the sign-in composition. */
export const AuthToolbar = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: 32px;

  @media ${NARROW_MEDIA} {
    margin-bottom: 24px;
  }
`;

export const AuthBrand = styled.a`
  margin: 0;
`;

export const AuthHeaderActions = styled.div`
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  @media (max-width: 398px) {
    gap: 0;
    #login-language {
      width: 40px;
      padding-inline: 0;
      justify-content: center;
    }
    #login-language-value,
    #login-language svg:last-child {
      display: none;
    }
  }
`;

export const AuthIntro = styled.p`
  margin: -14px 0 20px;
  font-size: var(--text-label);
  line-height: 1.5;
  color: var(--muted);
  overflow-wrap: anywhere;

  strong {
    color: var(--ink);
    font-weight: 600;
  }
`;

export const LanguageGlobe = styled.svg`
  width: 17px;
  height: 17px;
  flex-shrink: 0;
`;

export const LanguageChevron = styled.svg`
  margin-left: auto;
  width: 13px;
  height: 13px;
`;

export const LoginLanguage = styled.button`
  position: static;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  min-height: var(--control-size);
  max-width: 100%;
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-button);
  background: var(--panel-bg);
  text-decoration: none;
  color: var(--ink);
  font: inherit;
  font-size: var(--text-small);
  font-weight: 500;
  cursor: pointer;

  &:hover {
    background: var(--dark-soft, #eaf1e2);
    border-color: var(--dark-border, #a9bb9a);
  }
`;

export const registrationAgreement = css`
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr);
  align-items: start;
  gap: var(--space-3);
  min-height: var(--control-size);
  margin: 0;
  padding: 12px 0;
  font-size: var(--text-small);
  line-height: 20px;
  color: var(--muted);
  cursor: pointer;

  input {
    width: 20px;
    height: 20px;
    min-height: 20px;
    margin: 0;
    padding: 0;
    border: 1px solid var(--dark-border, var(--line));
    border-radius: var(--radius-button);
    background: var(--surface);
    accent-color: var(--dark-positive, #49683e);
    cursor: pointer;
  }

  @media (forced-colors: none) {
    input {
      appearance: none;
      display: grid;
      place-content: center;
      border-radius: 6px;
      border-color: var(--muted);
      color: var(--base);
    }
    input:checked {
      border-color: var(--ink);
      background: var(--ink);
    }
    input::before {
      content: '';
      width: 5px;
      height: 10px;
      border: solid currentColor;
      border-width: 0 2px 2px 0;
      transform: translateY(-1px) rotate(45deg) scale(0);
      transition: transform 140ms ease;
    }
    input:checked::before {
      transform: translateY(-1px) rotate(45deg) scale(1);
    }
  }

  a {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
`;

export const AuthForm = styled.form`
  display: grid;
  width: 100%;
  gap: var(--space-2);

  > label:not(.${registrationAgreement}) {
    font-size: var(--text-label);
    color: var(--muted);

    &:not(:first-child) {
      margin-top: 8px;
    }

    &[hidden] {
      display: none;
    }
  }

  > input {
    width: 100%;
    box-sizing: border-box;
    min-height: 48px;
    padding: 10px 12px;
    border: 1px solid var(--dark-border, var(--line));
    border-radius: var(--radius-button);
    background: var(--surface);

    &[hidden] {
      display: none;
    }
  }

  > button {
    padding: 9px 16px;
    background: var(--lime);
    color: var(--on-lime);
    border: 0;
    border-radius: var(--radius-button);
    min-height: 48px;
    margin-top: 12px;
    font-weight: 650;
  }

  /* The agreement row already provides the same 20px breathing room on both sides. */
  &:has(.${registrationAgreement}) > button {
    margin-top: 0;

    &:disabled {
      background: var(--soft);
      color: var(--muted);
      cursor: not-allowed;
      opacity: 1;
    }
  }
`;

export const AuthHelp = styled.p`
  margin: 0;
  font-size: var(--text-small);
  line-height: 1.55;
  color: var(--muted);
`;

export const passwordHelp = css`
  min-height: 40px;

  &[data-strength='0'],
  &[data-strength='1'] {
    color: var(--danger-text);
  }

  &[data-strength='3'],
  &[data-strength='4'] {
    color: var(--positive);
  }
`;

export const AuthActionRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  column-gap: var(--space-3);
  row-gap: var(--space-1);
  margin-top: 8px;
`;

export const AuthTextButton = styled.button`
  background: transparent;
  border: 0;
  border-radius: var(--radius-button);
  padding: 8px 0;
  min-height: var(--control-size);
  font-size: var(--text-label);
  color: var(--positive);
  font-weight: 550;

  &:hover {
    text-decoration: underline;
    text-underline-offset: 4px;
  }
`;

export const AuthDivider = styled.div`
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin: 16px 0;
  border: 0;
  color: var(--muted);
  font-size: var(--text-small);
  line-height: 20px;

  &::before,
  &::after {
    content: '';
    flex: 1;
    height: 1px;
    background: var(--line);
  }

  span {
    padding: 0;
  }

  @media ${NARROW_MEDIA} {
    margin: 20px 0;
  }
`;

export const Messengers = styled.div`
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: var(--space-2-5);

  svg {
    flex: none;
  }

  &:has(> :nth-child(3)) > button {
    flex-direction: column;
    gap: 5px;
    padding: 11px 2px;
    font-size: var(--text-label);
    line-height: 18px;
  }
`;

export const authSecondary = css`
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  width: 100%;
  min-height: 48px;
  padding: 10px 6px;
  border: 1px solid var(--dark-border, var(--line));
  border-radius: var(--radius-input);
  background: var(--surface);
  color: var(--ink);
  font-size: var(--text-control);
  font-weight: 550;
  line-height: 21px;
  overflow-wrap: anywhere;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    transform 120ms ease;

  @media (hover: hover) {
    &:enabled:hover,
    &:any-link:hover {
      background: var(--soft);
      border-color: var(--muted);
    }
  }

  &:active {
    transform: scale(0.98);
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none;
    &:active {
      transform: none;
    }
  }
`;

export const WhatsAppAction = styled(PrimaryButton)`
  && {
    gap: var(--space-2);
    width: 100%;
    min-height: 48px;
    font-size: var(--text-control);
    white-space: normal;
    text-decoration: none;
  }

  &[aria-disabled='true'] {
    cursor: default;
    opacity: 0.8;
  }
`;

export const TelegramLogin = styled.a`
  margin: 0;
  text-decoration: none;
`;

export const telegramWaiting = css`
  &::before {
    content: '';
    width: 12px;
    height: 12px;
    border: 2px solid var(--dark-border, #d5dfcc);
    border-top-color: var(--positive);
    border-radius: 50%;
    animation: auth-waiting 900ms linear infinite;
  }

  @keyframes auth-waiting {
    to {
      transform: rotate(360deg);
    }
  }
`;

export const authLegal = css`
  margin-top: 20px;
  justify-content: center;
`;

export const AuthFeedback = styled.div`
  margin-top: 16px;

  p {
    color: var(--muted);
    font-size: var(--text-label);
    line-height: 1.5;
    margin: 0;
  }

  p[data-tone='error'] {
    color: var(--danger-text);
  }
`;
