import { MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';

export const RebalanceSection = styled.aside`
  & {
    padding: clamp(62px, 6.65vw, 112px) 0;
    background: var(--pale);
  }
  & .wrap {
    display: grid;
    grid-template-columns: 58% 36%;
    gap: 6%;
    align-items: center;
  }
  & .ink {
    color: var(--green);
    transform: rotate(-3deg);
    transform-origin: 0 50%;
    margin-bottom: 0.55em;
  }
  & h2 {
    font-size: clamp(40px, 4.35vw, 64px);
    max-width: 22ch;
  }
  & p {
    margin: 1.35em 0 0;
    max-width: 51ch;
  }
  & p + p {
    margin-top: 0.7em;
  }
  :where(&) .mug {
    position: relative;
    width: 83%;
    margin-inline: auto;
  }
  :where(&) .mug [data-actor] {
    transform: translateX(-3%) scale(1.19);
    filter: drop-shadow(0 11px 8px #4634140e);
  }
  :where(&) .mug svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  :where(&) .mug path {
    fill: #fffef4;
    stroke: #886007;
    stroke-width: 1.6;
    transform-origin: center;
    transform-box: fill-box;
  }
  :root:not(.paused) :where(&) .mug path {
    animation: shine 3.2s ease-in-out infinite;
  }
  :root:not(.paused) :where(&) .mug path:nth-child(2) {
    animation-delay: 0.15s;
  }
  :root:not(.paused) :where(&) .mug path:nth-child(3) {
    animation-delay: 1.45s;
  }
  :where(&) .mug .ink {
    position: absolute;
    right: 9%;
    bottom: 4%;
    font-size: clamp(40px, 5vw, 81px);
    transform: rotate(12deg);
    margin: 0;
  }
  @media ${MOBILE_MEDIA} {
    & {
      padding-block: 52px 25px;
    }
    & .wrap {
      display: flex;
      flex-direction: column;
      max-width: 520px;
      align-items: start;
    }
    :where(&) .mug {
      width: min(60%, 265px);
      margin-top: 25px;
    }
    :where(&) .mug .ink {
      font-size: 3em;
    }
    & h2 {
      font-size: clamp(33px, 8.6vw, 48px);
    }
    & p {
      max-width: 40ch;
    }
  }
`;
