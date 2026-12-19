import { styled } from '@linaria/react';

export const Panel = styled.section`
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: var(--radius-sheet);
  padding: clamp(16px, 3vw, 26px);
  min-width: 0;
`;

export const Button = styled.button`
  color: inherit;
  font: inherit;
  cursor: pointer;
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: 24px;
  padding: 10px 18px;
`;

export const Heading = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2-5);
  flex-wrap: wrap;
`;

export const RangeHeading = styled.h2`
  margin: 26px 0 14px;
  &[aria-busy='true']::after {
    content: ' Updating… ';
    color: var(--muted);
    font-weight: 500;
    font-size: var(--text-small);
  }
`;

export const DataList = styled.dl`
  margin: 10px 0 0;
  dd {
    margin: 0;
    font-weight: 650;
  }
`;
