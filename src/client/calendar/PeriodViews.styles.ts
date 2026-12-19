import { css } from '@linaria/core';

export const eventTitle = css`
  font-weight: 630;
  line-height: 1.3;
  overflow-wrap: anywhere;
`;

export const eventList = css`
  list-style: none;
  padding: 0;
  margin-top: 8px;

  @media (max-width: 760px) {
    &:first-child {
      margin-top: 0;
    }
  }
`;

export const eventRow = css`
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  min-height: 54px;
  padding: 10px 0;
  border-top: 1px solid var(--line);

  @media (max-width: 760px) {
    /* Fit two lines in the reserved row while allowing longer titles to grow. */
    padding-block: 5px;
  }

  &:any-link:hover .${eventTitle} {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
`;

export const eventListNoTopBorder = css`
  @media (max-width: 760px) {
    margin-top: -10px;

    > li:first-child .${eventRow} {
      border-top: 0;
    }
  }
`;

export const eventTime = css`
  &[data-clock='12h'] {
    min-width: 8.5ch;
  }
  white-space: nowrap;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
`;

export const eventPoints = css`
  color: var(--dark-positive, #36551c);
  font-weight: 740;
  font-variant-numeric: tabular-nums;
`;

export const eventPointsNegative = css`
  color: var(--negative);
`;

export const eventPointsNeutral = css`
  color: var(--muted);
`;

export const detailMeta = css`
  margin: 0 0 10px;
  font-size: 13px;
  line-height: 1.4;
  color: var(--muted);
`;

export const detailPoints = css`
  display: inline-block;
  margin-top: 15px;
  padding: 3px 9px;
  border-radius: 8px;
  background: var(--dark-accent-soft, #eaf5d8);

  @media (max-width: 760px) {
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

export const eventField = css`
  margin-top: 23px;

  h3 {
    margin: 0;
    font-size: 16px;
  }

  p {
    margin-top: 6px;
    line-height: 1.5;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  @media (max-width: 760px) {
    margin-top: 20px;
  }
`;

export const score = css`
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

  @media (max-width: 760px) {
    margin-top: 0;
    font-size: 40px;
    letter-spacing: -0.04em;

    span {
      font-size: 0.65em;
    }
  }

  @media (min-width: 761px) {
    font-size: 43px;
  }
`;

export const periodEventsTitle = css`
  margin-top: 28px;
  font-size: 17px;

  @media (max-width: 760px) {
    margin-top: 24px;
  }
`;

export const eventDate = css`
  margin: 20px 0 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--muted);

  @media (max-width: 760px) {
    margin-top: 16px;
  }
`;

export const weekFigure = css`
  margin: 26px 0 0;

  @media (max-width: 760px) {
    margin-top: 20px;
  }
`;

export const weekChart = css`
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

export const chartPlot = css`
  display: block;
  position: relative;
  height: 128px;

  @media (max-width: 760px) {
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

export const chartBar = css`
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

export const chartWeekday = css`
  display: block;
  margin-top: 7px;
  font-size: 12px;
`;

export const chartValue = css`
  display: block;
  margin-top: 2px;
  font-size: 12px;
  font-weight: 650;
`;

export const chartCaption = css`
  color: var(--muted);
  font-size: 12px;
  margin-top: 10px;
`;

export const panelError = css`
  color: var(--dark-negative, #a34632);
  margin-top: 15px;

  p {
    margin: 0;
  }
`;

export const retryAction = css`
  margin-top: 12px;
`;

export const activityLoading = css`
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

export const skeletonDate = css`
  width: 84px;
  height: 10px;
  display: inline-block;
  vertical-align: middle;
  border-radius: 6px;
  background: var(--line);
`;

export const skeletonRow = css`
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
