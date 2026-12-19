import { NARROW_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { Button, Heading, Panel } from './controls.styles.js';

export const Bar = styled(Heading)`
  a {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2-5);
    flex-wrap: wrap;
    font-size: 20px;
    font-weight: 750;
    text-decoration: none;
  }
`;

export const PreviewNotice = styled.p`
  margin: 0 0 12px;
`;

export const PeriodBar = styled(Heading)`
  margin-bottom: 20px;
  color: var(--muted);
  font-size: var(--text-label);
  [role='group'] {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
  }
  &[aria-busy='true'] > span::before {
    content: ' Updating… ';
    color: var(--muted);
    font-weight: 500;
    font-size: var(--text-small);
  }
`;

export const PeriodOption = styled(Button)`
  padding: 9px 13px;
  font-size: var(--text-label);
  font-weight: 550;
  &[aria-pressed='true'] {
    color: var(--paper);
    background: var(--accent);
  }
  @media ${NARROW_MEDIA} {
    padding: 10px 8px;
    font-size: var(--text-small);
  }
`;

export const ReturnButton = styled(Button)`
  padding: 9px 13px;
  font-size: var(--text-label);
  font-weight: 550;
  margin-left: 8px;
`;

export const Metrics = styled.div`
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-4);
  margin-bottom: 16px;
  @media (max-width: 680px) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-2-5);
    font-size: var(--text-label);
  }
`;

export const Metric = styled(Panel)`
  font-weight: 550;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  &:last-child {
    background: var(--highlight);
    border-color: transparent;
  }
  b {
    display: block;
    font-size: clamp(30px, 5vw, 46px);
    margin-top: 8px;
    line-height: 1.1;
    overflow-wrap: anywhere;
  }
  @media (max-width: 680px) {
    &:last-child {
      grid-column: 1/-1;
      flex-direction: row;
      align-items: center;
      b {
        margin: 0;
      }
    }
  }
`;

export const ReportColumns = styled.div`
  display: grid;

  gap: var(--space-4);
  margin-bottom: 16px;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
  @media (max-width: 680px) {
    grid-template-columns: 1fr;
  }
`;

export const Scrollable = styled.div`
  overflow: auto;
`;

export const ReportTable = styled.table`
  width: 100%;
  border-collapse: collapse;
  font-size: var(--text-label);
  text-align: right;
  margin-top: 12px;
  td,
  th {
    padding: 10px 6px;
    border-bottom: 1px solid var(--line);
  }
  thead th {
    font-weight: 500;
    color: var(--muted);
    font-size: var(--text-small);
  }
  th:first-child {
    text-align: left;
    padding-left: 0;
  }
  @media (max-width: 680px) {
    td,
    th {
      padding: 9px 4px;
    }
    thead th {
      font-size: var(--text-caption);
    }
  }
`;

export const Costs = styled.ol`
  margin-bottom: 0;
  padding-left: 22px;
  li {
    padding: 8px;
    font-size: 20px;
    font-weight: 650;
    --meter-color: #d89650;
    &::marker {
      font-size: var(--text-label);
      color: var(--muted);
    }
  }
`;
