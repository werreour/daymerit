import { languageGrid } from '../ui/language-grid.js';
import { MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';

export const Menu = styled.div`
  position: relative;
  display: inline-flex;
  align-items: center;

  @media ${MOBILE_MEDIA} {
    position: static;
  }
`;

export const triggerOpen = css`
  background: var(--soft);
`;

export const MenuAnchor = styled.div`
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 25;
  display: grid;
  gap: var(--space-2);
  width: min(300px, calc(100vw - 40px));

  @media ${MOBILE_MEDIA} {
    top: calc(100% - 4px);
    width: min(300px, 100%);
  }
`;

export const MenuPopover = styled.div`
  width: 100%;
  max-height: min(440px, 70dvh);
  overflow-y: auto;
  padding: 10px;
  background: var(--surface);
  border: 1px solid var(--control-line);
  border-radius: var(--radius-panel);
  box-shadow: 0 8px 28px #263b211a;
  font-size: var(--text-small);
`;

export const LanguageOptionsContainer = styled.div`
  ${languageGrid}
  button:hover:not(:disabled) {
    background: var(--dark-soft, #f4f6ef);
  }

  button[aria-checked='true'] {
    background: var(--dark-accent-soft, #f4f6ef);
    border-color: var(--dark-border, #b2c5a5);
    font-weight: 600;
  }
`;

export const ErrorBanner = styled.div`
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-2);
  width: 100%;
  padding: 10px 10px 10px 12px;
  border: 1px solid var(--dark-danger-line, #edd4ce);
  border-radius: var(--radius-card);
  background: var(--danger-soft);
  color: var(--negative);
  box-shadow: 0 6px 20px #263b2114;
  font-size: var(--text-small);
  line-height: 1.45;
`;

export const ErrorText = styled.p`
  margin: 0;
  padding-top: 2px;
`;

export const ErrorDismiss = styled.button`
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
  font-size: var(--text-heading);
  line-height: 1;

  &:hover {
    background: color-mix(in srgb, var(--negative) 10%, transparent);
  }
`;
