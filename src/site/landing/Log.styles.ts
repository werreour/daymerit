import {
  COMPACT_MEDIA,
  DESKTOP_MEDIA,
  MOBILE_MEDIA,
  TABLET_MEDIA,
} from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';

export const LogSection = styled.section`
  :where(&) .rewards {
    display: flex;
    align-items: center;
  }
  & {
    --focus-ring: #609bf8;
    background: var(--evening);
    color: #f7f9ed;
    overflow: hidden;
  }
  & .split {
    grid-template-columns: 43% 50%;
  }
  :where(&) .phone-scene {
    position: relative;
    align-self: stretch;
  }
  :where(&) .phone-scene figure {
    width: 134%;
    position: absolute;
    bottom: 0;
    left: -17%;
    max-height: 97%;
    aspect-ratio: 1/1;
  }
  :where(&) .phone-scene figure > * {
    height: 100%;
    object-fit: contain;
    object-position: bottom;
  }
  :where(&) .doodle {
    position: absolute;
    top: 23%;
    right: 12%;
    color: var(--gold);
    width: 10%;
    height: auto;
    stroke-width: 4;
  }
  :where(&) .log {
    padding-block: clamp(64px, 6vw, 100px);
  }
  :where(&) .log h2 {
    max-width: none;
    color: #f8faef;
  }
  :where(&) .channels {
    margin-block: 1.6em 1.05em;
    --line: #f6fff329;
  }
  :where(&) .channels button[aria-pressed='true'] {
    background: var(--lime);
    color: #15271f;
  }
  :where(&) .log p {
    max-width: 39ch;
    color: #d4e2d4;
    font-size: 0.94em;
    min-height: 4.45em;
  }
  :where(&) .messages {
    display: flex;
    flex-direction: column;
    align-items: start;
    gap: var(--space-2-5);
    font-size: clamp(16px, 1.42vw, 21px);
    margin-top: 1em;
    width: 96%;
    font-weight: 520;
  }
  :where(&) .sent,
  :where(&) .reply {
    color: #12291d;
    padding: 0.78em 1.15em;
    border-radius: 1.45em;
    max-width: 91%;
  }
  :where(&) .sent {
    background: var(--lime);
    align-self: flex-end;
    border-bottom-right-radius: 0.2em;
  }
  :where(&) .reply {
    background: #f9fbf4;
    border-bottom-left-radius: 0.2em;
  }
  :where(&) .rewards {
    gap: 9px;
    margin-top: 6px;
    width: 100%;
    flex-wrap: wrap;
  }
  :where(&) .rewards button {
    border: 1px solid #ffffff5e;
    color: #effadd;
    font-size: 1.02em;
    border-radius: 35px;
    font-weight: 665;
    padding: 0.45em 1em;
    min-width: 3.3em;
  }
  :where(&) .rewards button:hover,
  :where(&) .rewards button[aria-pressed='true'] {
    color: #1a2e19;
    background: var(--gold);
    border-color: transparent;
  }
  :where(&) .rewards .ink {
    color: var(--gold);
    font-size: 1.24em;
    transform: rotate(-4deg);
    margin-left: 0.45em;
  }
  @media (max-width: 1110px) {
    :where(&) .channels button {
      padding-inline: 0.88em;
    }
    :where(&) .rewards {
      gap: var(--space-1-5);
    }
    :where(&) .rewards .ink {
      margin-left: 0.25em;
    }
    :where(&) .messages {
      width: 100%;
    }
    :where(&) .rewards button {
      min-width: 3em;
    }
    :where(&) .rewards .ink {
      font-size: 1.17em;
    }
    :where(&) .phone-scene figure {
      width: 155%;
      left: -27%;
    }
  }
  @media ${TABLET_MEDIA} {
    & .split {
      grid-template-columns: 39% 56%;
    }
    :where(&) .phone-scene figure {
      width: 170%;
      left: -36%;
    }
    :where(&) .log h2 {
      font-size: 4.9vw;
    }
    :where(&) .phone-scene .doodle {
      top: 29%;
      right: 5%;
    }
    :where(&) .log p {
      min-height: 4.4em;
    }
  }
  @media ${MOBILE_MEDIA} {
    & .split {
      grid-template-columns: 1fr;
      gap: 0;
    }
    :where(&) .log p {
      max-width: 45ch;
    }
    & .split {
      max-width: 520px;
      margin-inline: auto;
    }
    :where(&) .log {
      padding: 58px 0 16px;
    }
    :where(&) .log h2 {
      font-size: clamp(35px, 10.2vw, 52px);
      line-height: 1.03;
    }
    :where(&) .phone-scene {
      order: 2;
      width: 100%;
      place-self: center;
    }
    :where(&) .phone-scene figure {
      max-height: none;
      position: relative;
      width: min(114%, 440px);
      left: 50%;
      transform: translateX(-50%);
      margin-top: 4px;
    }
    :where(&) .doodle {
      max-width: 42px;
    }
    :where(&) .phone-scene .doodle {
      top: 19%;
      right: 20%;
    }
    :where(&) .messages {
      gap: 9px;
    }
    :where(&) .sent,
    :where(&) .reply {
      max-width: 95%;
    }
    :where(&) .channels {
      margin-block: 21px 14px;
    }
    :where(&) .log p {
      min-height: 4.3em;
    }
    :where(&) .rewards {
      gap: 7px;
    }
    :where(&) .rewards button {
      padding: 0.45em 0.84em;
      min-width: 2.8em;
    }
    :where(&) .rewards .ink {
      font-size: clamp(17px, 4.85vw, 22px);
    }
  }
  @media ${COMPACT_MEDIA} {
    :where(&) .messages {
      font-size: var(--text-control);
    }
    :where(&) .rewards .ink {
      font-size: var(--text-body);
    }
    :where(&) .rewards button {
      min-width: 40px;
    }
  }
  :where(&) .invocation {
    display: flex;
    align-items: center;
    gap: 0.55em;
    font-size: 0.95em;
    color: #e3efd7;
    align-self: flex-end;
    margin-bottom: -0.15em;
  }
  :where(&) .invocation span {
    color: var(--lime);
    font-weight: 680;
    display: grid;
    place-items: center;
    width: 1.55em;
    height: 1.55em;
    border-radius: 50%;
    border: 1px solid #ecffda4d;
    font-size: 0.85em;
  }
  :where(&) .reply + .invocation {
    margin-top: 0.56em;
  }
  :where(&) .voice .rewards {
    justify-content: flex-end;
    margin-top: 0;
    gap: 0.46em;
  }
  :where(&) .voice .rewards button {
    font-size: 0.87em;
    padding: 0.6em 0.84em;
    font-weight: 595;
    min-height: 40px;
  }
  :where(&) .voice .rewards .ink {
    font-size: 1.13em;
    order: 4;
    flex-basis: 100%;
    text-align: right;
    margin: 0.22em 0;
    transform: rotate(-2deg);
  }
  :where(&) .voice .rewards .ink a {
    display: inline-block;
  }
  :where(&) .log .lead {
    margin-top: 1.04em;
    min-height: 0;
    color: #ebf3e7;
    max-width: 44ch;
  }
  :where(&) .log #method {
    min-height: 3em;
    max-width: 44ch;
  }
  @media ${DESKTOP_MEDIA} {
    :where(&) .log {
      padding-block: clamp(54px, 5.25vw, 90px);
    }
    :where(&) .log h2 {
      font-size: clamp(36px, 4.7vw, 72px);
    }
  }
  @media ${MOBILE_MEDIA} {
    :where(&) .voice .rewards {
      gap: var(--space-1-5);
    }
    :where(&) .voice .rewards button {
      font-size: var(--text-label);
      padding: 0.64em 0.78em;
    }
  }
  @media ${COMPACT_MEDIA} {
    :where(&) .voice .rewards button {
      font-size: var(--text-small);
      padding: 0.6em 0.54em;
    }
  }
  :where(&) .log .channels button {
    padding-inline: 0.94em;
  }
`;
