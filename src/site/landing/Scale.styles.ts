import { MOBILE_MEDIA, TABLET_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';

export const ScaleSection = styled.div`
  :where(&) .meter-row {
    display: flex;
    align-items: center;
  }
  & {
    background: #f8ebd1;
    border-radius: clamp(28px, 3vw, 50px);
    padding: clamp(45px, 5.5vw, 92px) 6%;
    grid-template-columns: 44% 49%;
    color: #302318;
    --ink: #302318;
    --paper: #f8ebd1;
    --muted: #594737;
    --line: #3a220c32;
    overflow: hidden;
  }
  .dark & {
    background: #3a3024;
    color: #fff4dc;
    --ink: #fff4dc;
    --muted: #e5d7c5;
    --paper: #3a3024;
    --line: #fff1e138;
  }
  :where(&) .game {
    position: relative;
    margin: 0 -4% 0 -7%;
  }
  :where(&) .game::before {
    content: '';
    position: absolute;
    inset: 9% 9% 7%;
    border-radius: 50%;
    background: #ffcf684f;
  }
  :where(&) #score {
    font-size: clamp(60px, 7vw, 105px);
    position: absolute;
    top: 8%;
    right: 8%;
    transform: rotate(9deg);
    color: #9e380e;
    transition:
      opacity 0.15s,
      transform 0.22s;
  }
  .dark :where(&) #score {
    color: #ffd06b;
  }
  :where(&) #score.off {
    opacity: 0;
    transform: translateY(22%) rotate(-7deg) scale(0.8);
  }
  & h2 {
    font-size: clamp(45px, 4.7vw, 72px);
  }
  :where(&) .scales {
    margin-top: 1.4em;
    background: #fff3;
    gap: var(--space-1);
  }
  :where(&) .scales button {
    min-width: 5.1em;
    font-variant-numeric: tabular-nums;
  }
  :where(&) .meter {
    margin-top: 1.4em;
    width: 100%;
  }
  :where(&) .meter-row {
    justify-content: space-between;
    font-size: 0.97em;
  }
  :where(&) .meter-row:last-child {
    font-size: 0.8em;
    color: var(--muted);
  }
  :where(&) .track {
    margin: 0.5em 0;
    background: #8c543024;
    overflow: hidden;
    border-radius: var(--radius-sheet);
  }
  .dark :where(&) .track {
    background: #ffcf6833;
  }
  :where(&) .track::before {
    content: '';
    display: block;
    width: 25%;
    background: #eb742a;
    height: 0.7em;
    border-radius: var(--radius-sheet);
  }
  @media ${TABLET_MEDIA} {
    :where(&) .scales {
      gap: 2px;
    }
    & {
      grid-template-columns: 40% 55%;
      padding-inline: 5%;
    }
    & h2 {
      font-size: 5.25vw;
    }
    :where(&) .game {
      margin-left: -11%;
    }
  }
  @media ${MOBILE_MEDIA} {
    & {
      max-width: 520px;
      margin-inline: auto;
    }
    & h2 {
      font-size: clamp(35px, 10.2vw, 52px);
      line-height: 1.03;
    }
    & {
      padding: 36px 6% 6px;
    }
    :where(&) .game {
      order: 2;
      margin: 16px auto 0;
      width: min(88%, 320px);
    }
    & h2 {
      max-width: 11ch;
    }
    :where(&) #score {
      font-size: clamp(44px, 13vw, 60px);
    }
  }
  :where(&) .meter-row b:last-child {
    flex-shrink: 0;
  }
  :lang(zh) :where(&) #score,
  :lang(ja) :where(&) #score {
    font-family: Caveat, cursive;
    font-size: 2em;
  }
  :lang(zh) :where(&) #score,
  :lang(ja) :where(&) #score {
    font-size: clamp(52px, 6.4vw, 95px);
  }
`;
