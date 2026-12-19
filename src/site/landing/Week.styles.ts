import { Eyebrow } from './Typography.styles.js';
import {
  COMPACT_MEDIA,
  DESKTOP_MEDIA,
  MOBILE_MEDIA,
  TABLET_MEDIA,
} from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';

export const WeekSection = styled.section`
  :where(&) .date,
  :where(&) .total,
  :where(&) .bot-name {
    display: flex;
    align-items: center;
  }
  :where(&) .reflection p {
    margin-top: 1.1em;
  }
  & h2 {
    margin: 0.28em 0 0.88em;
  }
  :where(&) .recap {
    align-items: center;
    grid-template-columns: 49% 44%;
  }
  :where(&) .calendar {
    border-radius: 29px;
    padding: clamp(25px, 2.4vw, 40px);
    background: var(--white);
    box-shadow:
      0 12px 38px #12321a0a,
      0 1px 5px #25441a08;
    border: 1px solid var(--line);
    font-size: clamp(15px, 1.3vw, 20px);
  }
  :where(&) .date {
    gap: 0.44em;
    font-weight: 625;
  }
  :where(&) .date span {
    margin-left: auto;
    font-size: 0.81em;
    color: var(--muted);
    font-weight: 500;
  }
  :where(&) .total {
    gap: 0.5em;
    align-items: baseline;
    color: var(--muted);
    margin: 1em 0 0.7em;
  }
  :where(&) .total b {
    font-size: 2.6em;
    line-height: 1;
    color: var(--ink);
    letter-spacing: -0.07em;
  }
  :where(&) #chart {
    display: flex;
    height: clamp(170px, 14vw, 224px);
    position: relative;
    gap: 0.31em;
    margin-top: 1.55em;
  }
  :where(&) #chart::after {
    content: '';
    position: absolute;
    inset: auto 0 calc(2.15em + (100% - 2.15em) * var(--goal-ratio, 0.666667)) 0;
    transition: bottom 0.41s cubic-bezier(0.22, 0.9, 0.27, 1);
    border-top: 1.5px dashed var(--green);
    opacity: 0.64;
    pointer-events: none;
  }
  :where(&) #chart button {
    position: relative;
    flex: 1;
    display: grid;
    grid-template-rows: 1fr 2.15em;
    font-size: 1em;
    text-align: center;
    justify-items: center;
    align-items: end;
    color: var(--muted);
  }
  :where(&) .column {
    width: 77%;
    max-width: 49px;
    display: grid;
    align-items: end;
    height: 100%;
  }
  :where(&) .bar {
    width: 100%;
    height: var(--height);
    background: var(--pale);
    border-radius: 10px 10px 3px 3px;
    position: relative;
    transition: background 0.22s;
  }
  .dark :where(&) .bar {
    background: #436047;
  }
  :where(&) .bar b {
    font-size: 0.77em;
    font-weight: 610;
    position: absolute;
    display: flex;
    align-items: center;
    justify-content: center;
    bottom: 0.6em;
    inset-inline: 0;
    color: var(--ink);
  }
  :where(&) #chart button[aria-pressed='true'] .bar,
  :where(&) #chart button:hover .bar {
    background: #b6df80;
  }
  :where(&) #chart button[aria-pressed='true'] b,
  :where(&) #chart button:hover b {
    color: #15271f;
  }
  :where(&) #chart button[aria-pressed='true'] {
    color: var(--ink);
    font-weight: 710;
  }
  :where(&) #events {
    position: relative;
    min-height: 8.7em;
    margin-top: 1.2em;
    padding-top: 1em;
    border-top: 1px solid var(--line);
  }
  :where(&) #events h4 {
    margin: 0 0 0.62em;
    font-size: 0.97em;
    font-weight: 665;
  }
  :where(&) #events p {
    display: flex;
    align-items: center;
    gap: 0.6em;
    max-width: none;
    margin: 0.25em 0;
    font-size: 0.92em;
  }
  :where(&) #events p::before {
    content: '';
    height: 0.46em;
    width: 0.46em;
    flex: none;
    border-radius: 50%;
    background: var(--green);
  }
  :where(&) #events .late::before {
    background: #d37958;
  }
  :where(&) #events b {
    color: var(--ink);
    margin-left: auto;
    font-weight: 590;
  }
  :where(&) .questions {
    display: flex;
    gap: 0.65em;
    font-size: clamp(14px, 1.17vw, 17px);
    margin: 1.8em 0 1em;
    flex-wrap: wrap;
  }
  :where(&) .questions button {
    border: 1px solid var(--line);
    border-radius: 30px;
    padding: 0.72em 1.05em;
    font-weight: 580;
    white-space: nowrap;
  }
  :where(&) .questions button[aria-pressed='true'],
  :where(&) .questions button:hover {
    background: var(--ink);
    color: var(--paper);
  }
  :where(&) .bot-answer {
    background: var(--pale);
    border-radius: 2px 25px 25px 25px;
    padding: 1.12em 1.35em 1.25em;
    min-height: 10.4em;
    font-size: 0.94em;
  }
  :where(&) .bot-name {
    gap: 0.5em;
    font-weight: 700;
    font-size: 0.95em;
    margin-bottom: 0.75em;
  }
  :where(&) .bot-name img {
    width: 1.5em;
    height: 1.5em;
  }
  :where(&) .total .ink {
    font-size: 1.21em;
    margin-left: auto;
    white-space: nowrap;
    transform: rotate(-5deg);
    color: var(--green);
  }
  @media (max-width: 1110px) {
    :where(&) .questions {
      gap: 0.36em;
    }
    :where(&) .questions button {
      padding-inline: 0.8em;
    }
  }
  @media ${TABLET_MEDIA} {
    :where(&) .recap {
      grid-template-columns: 50% 45%;
    }
    :where(&) .calendar {
      font-size: var(--text-label);
      padding: 22px;
    }
    :where(&) .questions button {
      font-size: var(--text-small);
    }
    :where(&) .date span {
      font-size: 0.76em;
    }
  }
  @media ${MOBILE_MEDIA} {
    :where(&) .reflection p {
      max-width: 45ch;
    }
    :where(&) .recap {
      max-width: 520px;
      margin-inline: auto;
    }
    & {
      max-width: 520px;
    }
    & ${Eyebrow} {
      justify-content: start;
    }
    & h2 {
      margin: 0.4em 0 0.8em;
      max-width: 12ch;
      text-wrap: initial;
    }
    :where(&) .calendar {
      padding: clamp(18px, 5.33vw, 28px);
      font-size: clamp(14px, 3.8vw, 17px);
      border-radius: 22px;
    }
    :where(&) #chart {
      height: 165px;
    }
    :where(&) .bar {
      border-radius: 7px 7px 3px 3px;
    }
    :where(&) .column {
      width: 83%;
    }
    :where(&) .reflection {
      padding-top: 2.1em;
    }
    :where(&) .reflection p {
      margin-top: 0.8em;
    }
    :where(&) .questions {
      margin: 1.5em 0 0.83em;
    }
    :where(&) .questions button {
      font-size: clamp(13px, 3.55vw, 16px);
      min-height: 43px;
    }
    :where(&) .bot-answer {
      min-height: 9.5em;
    }
    :where(&) .total .ink {
      font-size: 1.21em;
    }
  }
  @media ${COMPACT_MEDIA} {
    :where(&) .total .ink {
      font-size: 1.07em;
    }
    :where(&) .questions button {
      font-size: var(--text-caption);
      padding-inline: 0.68em;
    }
  }
  :where(&) .recap-intro {
    max-width: 46ch;
    text-wrap: pretty;
  }
  & h2 {
    margin-bottom: 0.34em;
  }
  :where(&) .recap-intro {
    max-width: 66ch;
    margin-bottom: clamp(35px, 3.6vw, 53px);
  }
  :where(&) .try-target {
    display: flex;
    align-items: center;
    gap: 1.1em;
    margin: 1.5em 0 0.7em;
    font-size: 0.93em;
    font-weight: 595;
    flex-wrap: wrap;
  }
  :where(&) .targets button {
    padding: 0.57em 1.05em;
    min-width: var(--control-size);
    min-height: 39px;
  }
  :where(&) .questions {
    margin-top: 1.25em;
    gap: 0.48em;
  }
  :where(&) .questions button {
    padding-inline: 0.81em;
  }
  :where(&) #week-goal {
    font-variant-numeric: tabular-nums;
  }
  :where(&) #answer {
    text-wrap: pretty;
  }
  :root:not(.paused) :where(&) .questions button:active {
    transform: scale(0.94);
    transition-duration: 0.08s;
  }
  :where(&) .bar {
    transform-origin: bottom;
  }
  @media ${DESKTOP_MEDIA} and (max-width: 1030px) {
    :where(&) .try-target {
      gap: 0.65em;
    }
    :where(&) .targets button {
      padding: 0.52em 0.77em;
    }
    :where(&) .questions {
      font-size: var(--text-small);
      gap: 5px;
    }
    :where(&) .questions button {
      padding-inline: 0.6em;
    }
  }
  @media ${MOBILE_MEDIA} {
    :where(&) .questions {
      gap: 5px;
    }
    :where(&) .questions button {
      padding-inline: 0.73em;
    }
    :where(&) .try-target {
      gap: 0.8em;
      margin-top: 1.27em;
    }
    :where(&) .targets button {
      padding: 0.58em 0.93em;
    }
  }
  @media ${COMPACT_MEDIA} {
    :where(&) .questions {
      gap: var(--space-1);
    }
    :where(&) .questions button {
      font-size: var(--text-caption);
      padding-inline: 0.5em;
    }
    :where(&) .try-target {
      font-size: var(--text-label);
      gap: 0.6em;
    }
    :where(&) .targets button {
      padding: 0.55em 0.63em;
    }
  }
  @media ${MOBILE_MEDIA} {
    :where(&) .reflection p {
      max-width: 36ch;
    }
  }
  :where(&) .calendar,
  :where(&) .reflection,
  :where(&) .recap > * {
    min-width: 0;
  }
`;
