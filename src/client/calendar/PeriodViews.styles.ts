import { DESKTOP_MEDIA, MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';

export const eventTitle = css`
  font-weight: 630;
  line-height: 1.3;
  overflow-wrap: anywhere;
`;

export const EventList = styled.ul`
  list-style: none;
  padding: 0;
  margin-top: 8px;

  @media ${MOBILE_MEDIA} {
    &:first-child {
      margin-top: 0;
    }
  }
`;

export const eventRow = css`
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-2-5);
  min-height: 54px;
  padding: 10px 0;
  border-top: 1px solid var(--line);

  @media ${MOBILE_MEDIA} {
    /* Fit two lines in the reserved row while allowing longer titles to grow. */
    padding-block: 5px;
  }

  &:any-link:hover .${eventTitle} {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
`;

export const eventListNoTopBorder = css`
  @media ${MOBILE_MEDIA} {
    margin-top: -10px;

    > li:first-child .${eventRow} {
      border-top: 0;
    }
  }
`;

export const EventTime = styled.time`
  &[data-clock='12h'] {
    min-width: 8.5ch;
  }
  white-space: nowrap;
  font-size: var(--text-small);
  font-variant-numeric: tabular-nums;
  color: var(--muted);
`;

export const eventPoints = css`
  color: var(--selected-text);
  font-weight: 740;
  font-variant-numeric: tabular-nums;
`;

export const eventPointsNegative = css`
  color: var(--negative);
`;

export const eventPointsNeutral = css`
  color: var(--muted);
`;

export const DetailMeta = styled.p`
  margin: 0 0 10px;
  font-size: var(--text-small);
  line-height: 1.4;
  color: var(--muted);
`;

export const DetailPoints = styled.span`
  display: inline-block;
  margin-top: 15px;
  padding: 3px 9px;
  border-radius: var(--radius-small);
  background: var(--dark-accent-soft, #eaf5d8);

  @media ${MOBILE_MEDIA} {
    margin-top: 0;
  }
`;

export const detailPointsNegative = css`
  background: var(--dark-danger-soft, #f9eeeb);
`;

export const detailPointsNeutral = css`
  background: transparent;
  box-shadow: inset 0 0 0 1px currentColor;
`;

export const EventField = styled.section`
  margin-top: 23px;

  h3 {
    margin: 0;
    font-size: var(--text-body);
  }

  p {
    margin-top: 6px;
    line-height: 1.5;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  @media ${MOBILE_MEDIA} {
    margin-top: 20px;
  }
`;

export const Score = styled.p`
  margin-top: 16px;
  font-size: 50px;
  line-height: 1;
  font-weight: 780;
  letter-spacing: -0.07em;
  font-variant-numeric: tabular-nums;

  span {
    color: var(--muted);
    font-size: 0.64em;
    font-weight: 530;
  }

  @media ${MOBILE_MEDIA} {
    margin-top: 0;
    font-size: 40px;
    letter-spacing: -0.04em;

    span {
      font-size: 0.65em;
    }
  }

  @media ${DESKTOP_MEDIA} {
    font-size: 43px;
  }
`;

export const PeriodEventsTitle = styled.h3`
  margin-top: 28px;
  font-size: 17px;

  @media ${MOBILE_MEDIA} {
    margin-top: 24px;
  }
`;

export const EventDate = styled.h4`
  margin: 20px 0 0;
  font-size: var(--text-small);
  font-weight: 600;
  color: var(--muted);

  @media ${MOBILE_MEDIA} {
    margin-top: 16px;
  }
`;

export const WeekFigure = styled.figure`
  margin: 26px 0 0;

  @media ${MOBILE_MEDIA} {
    margin-top: 20px;
  }
`;

export const Chart = styled.div`
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 7px;
`;

export const chartDay = css`
  min-width: 0;
  text-align: center;
  border-radius: 5px;

  &:any-link:hover {
    background: var(--dark-soft, #f3f6ee);
  }
`;

export const ChartPlot = styled.span`
  display: block;
  position: relative;
  height: 128px;

  @media ${MOBILE_MEDIA} {
    height: 104px;
  }

  &::before {
    content: '';
    position: absolute;
    left: -4px;
    right: -4px;
    bottom: var(--target-line);
    border-top: 1px dashed var(--dark-muted, #b2bea7);
  }

  &::after {
    content: '';
    position: absolute;
    left: -4px;
    right: -4px;
    bottom: var(--zero-line);
    border-top: 1px solid var(--line);
  }
`;

export const ChartBar = styled.span`
  position: absolute;
  width: 65%;
  left: 17.5%;
  background: var(--dark-positive, #b6d78e);
  border-radius: 5px 5px 0 0;
  min-height: 2px;
`;

export const chartBarNegative = css`
  background: var(--dark-negative, #e5b3a5);
  border-radius: 0 0 5px 5px;
`;

export const ChartWeekday = styled.span`
  display: block;
  margin-top: 7px;
  font-size: var(--text-caption);
`;

export const ChartValue = styled.span`
  display: block;
  margin-top: 2px;
  font-size: var(--text-caption);
  font-weight: 650;
`;

export const ChartCaption = styled.figcaption`
  color: var(--muted);
  font-size: var(--text-caption);
  margin-top: 10px;
`;

export const PanelError = styled.div`
  color: var(--danger-text);
  margin-top: 15px;

  p {
    margin: 0;
  }
`;

export const LoadingPlaceholder = styled.div`
  > p {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  @media (prefers-reduced-motion: no-preference) {
    > div {
      animation: activity-pulse 1.1s ease-in-out infinite alternate;
    }
  }

  @keyframes activity-pulse {
    to {
      opacity: 0.55;
    }
  }
`;

export const SkeletonDate = styled.span`
  width: 84px;
  height: 10px;
  display: inline-block;
  vertical-align: middle;
  border-radius: 6px;
  background: var(--line);
`;

export const SkeletonRow = styled.div`
  grid-template-columns: 34px minmax(0, 1fr) 22px;

  span {
    height: 10px;
    border-radius: 6px;
    background: var(--line);
  }

  span:nth-child(2) {
    width: 72%;
    height: 13px;
  }

  li:nth-child(2) & span:nth-child(2) {
    width: 49%;
  }

  li:nth-child(3) & span:nth-child(2) {
    width: 61%;
  }
`;

export const panelReveal = css`
  animation: period-panel-reveal 160ms ease-out;

  @keyframes period-panel-reveal {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    animation: none;
  }
`;
