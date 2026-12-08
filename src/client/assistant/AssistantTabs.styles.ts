import { css } from '@linaria/core';

/* The indicator moves while labels and the card stay anchored. */
export const assistantTabs = css`
  position: relative;
  isolation: isolate;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0;
  padding: 4px;
  background: #f0f3ed;
  border-radius: 12px;
  margin-bottom: 16px;
`;

export const assistantTabIndicator = css`
  position: absolute;
  inset: 4px auto 4px 4px;
  width: calc((100% - 8px) / 3);
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 1px 3px #1d272214;
  transform: translateX(calc(var(--tab-index) * 100%));
  pointer-events: none;
  transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1);

  @media (prefers-reduced-motion: reduce) {
    transition: none;
  }
`;

export const assistantTab = css`
  position: relative;
  z-index: 1;
  border: 0;
  background: transparent;
  min-height: 44px;
  border-radius: 8px;
  padding: 9px 5px;
  color: var(--muted);
  font: inherit;
  font-size: 14px;
  font-weight: 550;
  cursor: pointer;
  transition:
    color 160ms ease,
    transform 120ms ease;

  &[aria-selected='true'] {
    background: transparent;
    color: var(--ink);
    box-shadow: none;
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
