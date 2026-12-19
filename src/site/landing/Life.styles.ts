import { ChoiceGroup } from './ChoiceGroup.styles.js';
import { Eyebrow } from './Typography.styles.js';
import { DESKTOP_MEDIA, MOBILE_MEDIA, TABLET_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';

export const LifeSection = styled.section`
  :where(&) .life-intro,
  :where(&) .life-take {
    display: grid;
    grid-template-columns: 45% 50%;
    gap: 5%;
    align-items: end;
  }
  :where(&) .life-intro h2 {
    margin-top: 0.31em;
  }
  :where(&) .life-intro p,
  :where(&) .life-take p {
    max-width: 46ch;
    text-wrap: pretty;
  }
  :where(&) .life-intro p {
    padding-bottom: 0.19em;
  }
  :where(&) .life-intro strong {
    color: var(--green);
    font-weight: 680;
    white-space: nowrap;
  }
  :where(&) .era-pick {
    display: none;
  }
  :where(&) .years {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: clamp(18px, 2.4vw, 39px);
    margin-top: clamp(32px, 3.8vw, 58px);
  }
  :where(&) .era {
    min-width: 0;
    --stage: #dcebf2;
    --year: #225b84;
  }
  :where(&) .era-job {
    --stage: #e9e3f7;
    --year: #644697;
  }
  :where(&) .era-family {
    --stage: #fae3d0;
    --year: #983b21;
  }
  .dark :where(&) .era-job {
    --stage: #3c374f;
    --year: #d3bffa;
  }
  .dark :where(&) .era-family {
    --stage: #573b30;
    --year: #ffbb98;
  }
  :where(&) .era-art {
    position: relative;
    overflow: hidden;
    border-radius: clamp(21px, 2vw, 33px);
    background: var(--stage);
    isolation: isolate;
    aspect-ratio: 1;
  }
  :where(&) .era-year {
    position: absolute;
    top: 7%;
    left: 7%;
    color: var(--year);
    font-size: clamp(25px, 2.9vw, 44px);
    transform: rotate(-8deg);
  }
  :where(&) .era-year::after {
    content: '';
    position: absolute;
    top: 102%;
    left: -4%;
    width: 115%;
    height: 0.19em;
    border-top: 0.07em solid;
    border-radius: 50%;
    transform: rotate(-4deg);
    opacity: 0.74;
  }
  :where(&) .era-body {
    font-size: clamp(15px, 1.26vw, 19px);
    margin-top: 1.5em;
  }
  :where(&) .era h3 {
    font-size: clamp(23px, 2.2vw, 34px);
    line-height: 1.12;
  }
  :where(&) .era ul {
    list-style: none;
    padding: 0;
    margin: 0.82em 0 1.12em;
  }
  :where(&) .era li,
  :where(&) .sum {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.45em;
  }
  :where(&) .era li {
    padding: 0.51em 0;
    border-bottom: 1px solid var(--line);
    line-height: 1.27;
  }
  :where(&) .era li b {
    font-weight: 640;
    color: var(--green);
  }
  :where(&) .sum {
    position: relative;
    align-items: center;
    gap: 1em;
  }
  :where(&) .sum strong {
    display: flex;
    align-items: baseline;
    gap: 0.2em;
    font-size: 1.65em;
    font-weight: 709;
    letter-spacing: -0.05em;
    line-height: 1.1;
  }
  :where(&) .sum small {
    font-size: 0.64em;
    letter-spacing: -0.03em;
    color: var(--muted);
    font-weight: 545;
  }
  :where(&) .sum-track {
    height: 0.52em;
    flex: 1;
    background: var(--line);
    border-radius: 1em;
    overflow: hidden;
  }
  :where(&) .sum-track::before {
    content: '';
    display: block;
    width: 90%;
    height: 100%;
    border-radius: inherit;
    background: var(--green);
    transform-origin: left;
    transform: scaleX(var(--earned, 1));
  }
  :where(&) .life-take {
    margin-top: clamp(44px, 5vw, 81px);
    align-items: center;
    padding-top: clamp(33px, 4.6vw, 67px);
    border-top: 1px solid var(--line);
  }
  :where(&) .life-take h3 {
    font-size: clamp(33px, 3.8vw, 55px);
    line-height: 1.05;
  }
  :root:not(.paused) :where(&) .sum-track::before {
    transition: transform 0.28s cubic-bezier(0.2, 0.82, 0.22, 1);
  }
  @media ${DESKTOP_MEDIA} and (max-width: 1030px) {
    :where(&) .era-body {
      font-size: clamp(13px, 1.57vw, 15px);
    }
    :where(&) .life-intro,
    :where(&) .life-take {
      grid-template-columns: 43% 53%;
      gap: 4%;
    }
  }
  @media ${MOBILE_MEDIA} {
    & {
      max-width: 520px;
    }
    :where(&) .life-intro,
    :where(&) .life-take {
      display: block;
    }
    :where(&) .life-intro ${Eyebrow} {
      justify-content: flex-start;
    }
    :where(&) .life-intro p,
    :where(&) .life-take p {
      margin-top: 1.08em;
    }
    :where(&) .era-pick {
      display: flex;
      margin-top: 1.58em;
      font-size: var(--text-control);
    }
    :where(&) .era-pick button {
      min-width: 4.7em;
      min-height: 40px;
    }
    :where(&) .years {
      margin-top: 18px;
      display: flex;
      gap: 0;
      overflow-x: auto;
      overscroll-behavior-x: contain;
      scroll-snap-type: x mandatory;
      scrollbar-width: none;
    }
    :where(&) .years::-webkit-scrollbar {
      display: none;
    }
    :where(&) .era {
      scroll-snap-align: center;
      flex: 0 0 100%;
    }
    :where(&) .era-year {
      font-size: clamp(32px, 9vw, 46px);
    }
    :where(&) .era-body {
      font-size: var(--text-body);
      margin-top: 1.32em;
      padding-bottom: 4px;
    }
    :where(&) .era h3 {
      font-size: 1.68em;
    }
    :where(&) .life-take h3 {
      font-size: clamp(30px, 8.5vw, 41px);
    }
  }
  :where(&) .sum-track {
    transform-origin: left;
  }
  :where(&) .era li b {
    display: inline-block;
  }
  :root:not(.paused) :where(&) .sum-track.counting::before {
    transition: none;
  }
  @media ${DESKTOP_MEDIA} and ${TABLET_MEDIA} {
    :where(&) .life-take h3 {
      font-size: 3.64vw;
    }
  }
  :where(&) .era li b {
    flex-shrink: 0;
  }
  :where(&) .era {
    min-width: 0;
  }
  :where(&) .era li {
    align-items: flex-start;
  }
  :lang(zh) :where(&) .era-year,
  :lang(ja) :where(&) .era-year {
    font-family: Caveat, cursive;
    font-size: 2em;
  }
  @media ${DESKTOP_MEDIA} {
    :where(&) .era-body {
      display: flex;
      flex-direction: column;
      flex: 1;
    }
    :where(&) .era {
      display: flex;
      flex-direction: column;
    }
    :where(&) .era-body .sum {
      margin-top: auto;
    }
  }
  :where(&) .era-pick${ChoiceGroup} {
    gap: 2px;
  }
  :where(&) .era-pick${ChoiceGroup} button {
    flex: 1 1 0;
    transform: none;
    transition: color 90ms linear;
  }
  :where(&) .era-pick${ChoiceGroup}.sliding::before {
    width: calc((100% - 14px) / 3);
    transform: translateX(calc(5px + var(--year-offset, 0) * (100% + 2px)));
  }
`;
