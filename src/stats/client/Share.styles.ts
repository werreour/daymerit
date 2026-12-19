import { styled } from '@linaria/react';

export const Basis = styled.p`
  font-size: var(--text-small);
  margin: 8px 0 0;
`;

export const ShareValue = styled.span`
  display: inline-block;
  margin-left: 8px;
  min-width: 5.5ch;
  font-size: var(--text-small);
  font-weight: 500;
  color: var(--muted);
  text-align: right;
`;

export const MeterTrack = styled.span`
  display: block;
  border-radius: var(--radius-small);
  height: 6px;
  margin-top: 6px;
  background: color-mix(in srgb, var(--line) 60%, transparent);
  span {
    display: block;
    border-radius: var(--radius-small);
    height: 6px;
    background: var(--meter-color, var(--bar));
  }
`;

export const InlineMeter = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  ${MeterTrack} {
    flex: 1;
    margin: 0;
  }
  @media (max-width: 560px) {
    display: block;
    ${MeterTrack} {
      margin-bottom: 4px;
    }
    ${ShareValue} {
      display: block;
      margin-left: 0;
    }
  }
`;

export const Rank = styled.div`
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 6px 12px;
  padding: 9px 0;
  align-items: baseline;
  justify-content: space-between;
  font-size: var(--text-label);
  overflow-wrap: anywhere;
  --meter-color: #669caa;
  ${MeterTrack} {
    grid-column: 1/-1;
    margin: 0;
  }
`;
