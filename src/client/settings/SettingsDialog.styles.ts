import { MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';
import { tapTransition } from '../styles/mixins/controls.js';
import { icon } from '../ui/controls.styles.js';

export const stickyHeaderDialog = css`
  && {
    height: min(810px, calc(100dvh - 40px));
    padding-top: 0;
    padding-bottom: 0;
    @media ${MOBILE_MEDIA} and (max-height: 740px) {
      height: 95dvh;
      max-height: 95dvh;
    }
  }
  &::after {
    content: '';
    display: block;
    position: sticky;
    bottom: 0;
    height: max(24px, var(--settings-padding), env(safe-area-inset-bottom));
    margin-inline: calc(-1 * var(--settings-padding));
    pointer-events: none;
    background: linear-gradient(
      to top,
      var(--dark-menu-shadow, rgb(20 49 29 / 16%)),
      transparent 24px
    );
    /* Feather the ends where classic scrollbars reserve a gutter. */
    mask-image: linear-gradient(
      to right,
      transparent,
      black 24px,
      black calc(100% - 24px),
      transparent
    );
    z-index: 1;
    opacity: 0;
    @supports (animation-timeline: scroll()) {
      animation: settings-shadow linear both;
      animation-timeline: scroll();
      animation-range: calc(100% - 24px) 100%;
    }
  }
  @keyframes settings-shadow {
    from {
      opacity: 1;
    }
    to {
      opacity: 0;
    }
  }
`;

export const index = css`
  fieldset:first-child {
    margin-top: 6px;
  }
`;

export const GroupLabel = styled.h3`
  margin: 24px 0 8px;
  color: var(--muted);
  font-weight: 600;
  font-size: var(--text-label);
  line-height: 1.4;
`;

export const group = css`
  min-width: 0;
  border-radius: 15px;
  background: var(--surface);
  > * + * {
    position: relative;
    &::before {
      position: absolute;
      content: '';
      height: 1px;
      background: var(--line);
      inset: 0 15px auto 46px;
    }
  }
  fieldset + & {
    margin-top: 16px;
    @media (max-width: 360px), (max-height: 740px) {
      margin-top: 10px;
    }
  }
`;

export const SettingsRowButton = styled.button`
  width: 100%;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: 12px 14px;
  @media (max-width: 360px), (max-height: 740px) {
    padding-block: 6px;
  }
  text-align: left;
  font-size: var(--text-body);
  font-weight: 520;
  ${tapTransition}
  .${icon} {
    flex: none;
    width: 20px;
    color: var(--positive);
  }
`;

export const LinkRow = styled(SettingsRowButton)`
  min-height: 52px;
  background: var(--surface);
  line-height: 1.35;
  border-radius: 13px;
  .${icon}:last-child {
    color: var(--muted);
    width: 15px;
  }
  .${group} > & {
    border-radius: 0;
    &:first-child {
      border-radius: 14px 14px 0 0;
    }
    &:last-child {
      border-radius: 0 0 14px 14px;
    }
    &:focus-visible {
      outline-offset: -3px;
    }
  }
  h3 + & {
    background: var(--surface);
  }
  @media (hover: hover) {
    &:hover {
      background: var(--paper);
    }
  }
`;

export const RowCopy = styled.span`
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 3px;
  overflow-wrap: anywhere;
  span + span {
    font-size: var(--text-small);
    line-height: 1.4;
    font-weight: 450;
    color: var(--muted);
  }
`;

export const Notice = styled.p`
  margin: 10px 0 0;
  color: var(--muted);
  font-size: var(--text-caption);
  line-height: 1.5;
`;

export const settingsLegal = css`
  margin-top: 8px;
  padding-top: 4px;

  a {
    text-decoration: underline;
    text-decoration-color: var(--line);
  }
`;

export const AccountHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  margin: 16px 0 8px;
  @media (max-width: 360px), (max-height: 740px) {
    margin-top: 8px;
  }
  h3 {
    margin: 0;
    overflow-wrap: anywhere;
  }
`;

export const SignOutButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: var(--control-size);
  padding: 8px 13px;
  color: var(--ink);
  background: var(--surface);
  border: 1px solid var(--border);
  font-size: var(--text-label);
  font-weight: 550;
  overflow-wrap: anywhere;
  box-shadow: var(--card-shadow);
  ${tapTransition}
  svg {
    width: 17px;
    height: 17px;
    flex: none;
  }
  @media (hover: hover) {
    &:hover {
      background: var(--accent-soft);
      border-color: var(--accent-border);
    }
  }
`;
