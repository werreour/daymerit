import { styled } from '@linaria/react';
import { Panel } from './controls.styles.js';

export const AnalyticsFailure = styled(Panel)`
  border-color: #bf824d;
  margin-bottom: 16px;
  background: color-mix(in srgb, #f8bc6c 12%, var(--paper));
  p {
    margin-top: 6px;
  }
`;

export const OperationsGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr));
  gap: var(--space-4);
  margin-bottom: 16px;
`;

export const Reading = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: var(--space-2-5);
  padding: 9px 0;
  border-bottom: 1px solid var(--line);
  overflow-wrap: anywhere;
  font-size: var(--text-label);
`;
