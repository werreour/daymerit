import { styled } from '@linaria/react';

/* The indicator tracks the selected tab while labels and card stay anchored. */
export const TabList = styled.div`
  position: relative;
  isolation: isolate;
  display: flex;
  align-items: stretch;
  gap: 0;
  padding: 4px;
  background: var(--dark-base, #f0f3ed);
  border-radius: var(--radius-card);
  margin-bottom: 16px;
  overflow-x: auto;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
`;

export const AssistantTabIndicator = styled.span`
  position: absolute;
  top: 4px;
  bottom: 4px;
  left: 0;
  width: var(--indicator-width, calc((100% - 8px) / 5));
  border-radius: var(--radius-small);
  background: var(--dark-soft, #fff);
  box-shadow:
    0 1px 3px var(--dark-tab-shadow, #1d272214),
    inset 0 0 0 1px var(--dark-accent-border, transparent);
  transform: translateX(var(--indicator-x, 4px));
  pointer-events: none;
  transition:
    transform 240ms cubic-bezier(0.22, 1, 0.36, 1),
    width 240ms cubic-bezier(0.22, 1, 0.36, 1);

  @media (prefers-reduced-motion: reduce) {
    transition: none;
  }
`;

export const AssistantTab = styled.button`
  position: relative;
  z-index: 1;
  flex: 1 0 auto;
  border: 0;
  background: transparent;
  min-height: var(--control-size);
  border-radius: var(--radius-small);
  padding: 9px 6px;
  color: var(--muted);
  font: inherit;
  font-size: var(--text-label);
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
  transition:
    color 160ms ease,
    transform 120ms ease;

  @media (max-width: 480px) {
    font-size: 12.5px;
    padding: 8px 4px;
  }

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
