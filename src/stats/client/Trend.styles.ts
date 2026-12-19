import { NARROW_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { Button, Heading, Panel } from './controls.styles.js';

export const TrendPanel = styled(Panel)`
  margin-bottom: 16px;
  --bar: #669caa;
  --trend-bottom: 0px;
`;

export const SeriesPlot = styled.div`
  margin: 14px 0 var(--trend-bottom, 28px);
  strong {
    font-size: var(--text-control);
  }
`;

export const MetricSwitch = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
`;

export const MetricChoice = styled(Button)`
  padding: 8px 12px;
  font-size: var(--text-small);
  font-weight: 550;
  &[aria-pressed='true'] {
    background: var(--highlight);
    border-color: transparent;
  }
  @media ${NARROW_MEDIA} {
    padding: 8px;
    font-size: var(--text-caption);
  }
`;

export const SeriesBasis = styled(Heading)`
  font-size: var(--text-small);
  margin: 8px 0 0;
`;

export const ZoomButton = styled(Button)`
  padding: 6px 12px;
`;

export const Plot = styled.div`
  display: grid;
  grid-template-columns: max-content 1fr;
  column-gap: var(--space-3);
  margin-top: 24px;
  @media ${NARROW_MEDIA} {
    column-gap: var(--space-1-5);
  }
`;

export const ScaleLabels = styled.div`
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  text-align: right;
  font-size: var(--text-caption);
  color: var(--muted);
  margin: -9px 0;
`;

export const Chart = styled.div`
  height: 192px;
  display: flex;
  align-items: stretch;
  border-block: 1px solid var(--line);
  background: linear-gradient(transparent 49.6%, var(--line) 49.6% 50.3%, transparent 50.3%);
`;

export const DayButton = styled.button`
  cursor: pointer;
  display: flex;
  flex: 1;
  align-items: end;
  justify-content: center;
  padding: 0;
  border: 0;
  background: transparent;
  border-radius: 4px;
  min-width: 0;
  span {
    background: var(--bar);
    width: min(76%, 60px);
    border-radius: 5px 5px 0 0;
  }
  &:is([data-active='true'], [aria-pressed='true'], :focus-visible) {
    background: color-mix(in srgb, var(--bar) 15%, transparent);
    span {
      background: var(--accent);
    }
  }
`;

export const Axis = styled(Heading)`
  color: var(--muted);
  grid-column: 2;
  flex-wrap: nowrap;
  margin: 10px 0 0;
  font-size: var(--text-caption);
  @media (max-width: 680px) {
    gap: 3px;
  }
  @media ${NARROW_MEDIA} {
    font-size: 11px;
  }
`;
