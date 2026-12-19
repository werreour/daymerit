import { styled } from '@linaria/react';
import { css } from '@linaria/core';
import { tapTransition } from '../styles/mixins/controls.js';
import { icon } from '../ui/controls.styles.js';

export const connectionsLinkCard = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  width: 100%;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  background: var(--surface);
  color: var(--ink);
  text-align: left;
  ${tapTransition}

  @media (hover: hover) {
    &:hover {
      background: var(--dark-paper, #f6f9f3);
      border-color: var(--dark-border, #cdd8c6);
    }
  }

  .${icon} {
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    color: var(--muted);
  }
`;

export const ConnectionsLinkCopy = styled.span`
  flex: 1;
  display: grid;
  gap: 2px;
  min-width: 0;
`;

export const ConnectionsLinkTitle = styled.span`
  font-size: var(--text-control);
  font-weight: 550;
  line-height: 1.35;
`;

export const ConnectionsLinkSubtitle = styled.span`
  color: var(--muted);
  font-size: var(--text-small);
  line-height: 1.4;
`;

export const ConnectionsLinkStatus = styled.small`
  margin-top: 2px;
  color: var(--muted);
  font-size: var(--text-caption);
  font-weight: 550;
  line-height: 1.3;
`;

export const connectionsLinkActive = css`
  color: var(--positive);
`;

export const ConnectionsHubList = styled.div`
  display: grid;
  margin-top: 12px;
  background: var(--surface);
  border-radius: 15px;
  > button.${connectionsLinkCard} {
    border: none;
    border-radius: 15px;
    position: relative;
    overflow-wrap: anywhere;
    &:focus-visible {
      outline-offset: -3px;
    }
    + button::before {
      position: absolute;
      content: '';
      height: 1px;
      background: var(--line);
      inset: 0 14px auto;
    }
  }
`;
