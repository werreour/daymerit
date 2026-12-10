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
`;

export const eventRow = css`
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  min-height: 54px;
  padding: 10px 0;
  border-top: 1px solid var(--line);

  &:hover .${eventTitle} {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
`;

export const eventTime = css`
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
`;

export const eventPoints = css`
  color: #36551c;
  font-weight: 740;
  font-variant-numeric: tabular-nums;
`;

export const eventPointsNegative = css`
  color: var(--negative);
`;

export const detailPoints = css`
  display: inline-block;
  margin-top: 15px;
  padding: 3px 9px;
  border-radius: 8px;
  background: #eaf5d8;
`;

export const detailPointsNegative = css`
  background: #f9eeeb;
`;

export const eventField = css`
  margin-top: 23px;

  h3 {
    font-size: 16px;
  }

  p {
    margin-top: 6px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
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

  @media (min-width: 761px) {
    font-size: 43px;
  }
`;

export const periodEventsTitle = css`
  margin-top: 28px;
  font-size: 17px;
`;

export const eventDate = css`
  margin: 20px 0 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--muted);
`;

export const weekFigure = css`
  margin: 26px 0 0;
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

  &:hover {
    background: #f3f6ee;
  }
`;

export const chartPlot = css`
  display: block;
  position: relative;
  height: 128px;

  &::before {
    content: '';
    position: absolute;
    left: -4px;
    right: -4px;
    bottom: var(--target-line);
    border-top: 1px dashed #b2bea7;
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
  background: #b6d78e;
  border-radius: 5px 5px 0 0;
  min-height: 2px;
`;

export const chartBarNegative = css`
  background: #e5b3a5;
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
  color: #a34632;
  margin-top: 15px;

  p {
    margin: 0;
  }
`;

export const retryAction = css`
  margin-top: 12px;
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
