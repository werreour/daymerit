import { css } from '@linaria/core';

export const languageMenu = css`
  position: relative;
  display: inline-flex;
  align-items: center;

  @media (max-width: 760px) {
    position: static;
  }
`;

export const triggerOpen = css`
  background: var(--soft);
`;

export const menuAnchor = css`
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 25;
  display: grid;
  gap: 8px;
  width: min(300px, calc(100vw - 40px));

  @media (max-width: 760px) {
    top: calc(100% - 4px);
    width: min(300px, 100%);
  }
`;

export const menuPopover = css`
  width: 100%;
  max-height: min(440px, 70dvh);
  overflow-y: auto;
  padding: 10px;
  background: var(--surface);
  border: 1px solid var(--dark-line, #e0e7dc);
  border-radius: 16px;
  box-shadow: 0 8px 28px #263b211a;
  font-size: 13px;
  animation: language-menu-appear 140ms ease-out;

  @keyframes language-menu-appear {
    from {
      opacity: 0;
      transform: translateY(-4px);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }
`;

export const languageOptions = css`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;

  button {
    min-height: 44px;
    padding: 10px;
    border: 1px solid transparent;
    border-radius: 9px;
    background: var(--surface);
    color: var(--ink);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  button:hover:not(:disabled) {
    background: var(--dark-soft, #f4f6ef);
  }

  button[aria-checked='true'] {
    background: var(--dark-accent-soft, #f4f6ef);
    border-color: var(--dark-border, #b2c5a5);
    font-weight: 600;
  }

  button:disabled {
    opacity: 0.6;
    cursor: default;
  }
`;

export const errorBanner = css`
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 10px 10px 10px 12px;
  border: 1px solid var(--dark-danger-line, #edd4ce);
  border-radius: 12px;
  background: var(--danger-soft);
  color: var(--negative);
  box-shadow: 0 6px 20px #263b2114;
  font-size: 13px;
  line-height: 1.45;
`;

export const errorText = css`
  margin: 0;
  padding-top: 2px;
`;

export const errorDismiss = css`
  flex: none;
  display: inline-grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: inherit;
  font-size: 18px;
  line-height: 1;

  &:hover {
    background: color-mix(in srgb, var(--negative) 10%, transparent);
  }
`;
