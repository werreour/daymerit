import { styled } from '@linaria/react';
import { MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { Panel } from './controls.styles.js';

export const EngagementPanel = styled(Panel)`
  margin-bottom: 16px;
  h3 {
    margin: 0;
    font-size: var(--text-label);
    color: var(--accent);
  }
  select {
    max-width: 100%;
    padding: 8px 12px;
    font: inherit;
    font-size: var(--text-label);
    border-radius: var(--radius-small);
    color: var(--ink);
    background: var(--paper);
    border: 1px solid var(--line);
  }
`;

export const Groups = styled.div`
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-4);
  margin: 20px 0;
  @media ${MOBILE_MEDIA} {
    grid-template-columns: 1fr;
  }
`;
