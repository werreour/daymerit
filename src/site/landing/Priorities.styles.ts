import {
  COMPACT_MEDIA,
  DESKTOP_MEDIA,
  MOBILE_MEDIA,
  TABLET_MEDIA,
} from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';

export const PrioritiesSection = styled.section`
  & {
    grid-template-columns: 48% 45%;
  }
  & h2 {
    font-size: min(4.73vw, 69px);
    line-height: 1.04;
  }
  & h2 + p {
    margin-top: 1.75em;
  }
  :where(&) .sheet-demo {
    padding: 0 3% 0 1%;
    display: grid;
    justify-items: center;
    gap: clamp(35px, 3.5vw, 54px);
  }
  :where(&) .paper {
    position: relative;
    isolation: isolate;
    width: 100%;
    padding: clamp(27px, 3.1vw, 52px);
    color: #1a3025;
    transform: rotate(2deg);
  }
  :where(&) .paper::before,
  :where(&) .paper::after {
    content: '';
    position: absolute;
    inset: 0;
    background: #fffefb;
    border: 1px solid #19291613;
    border-radius: var(--radius-small);
    box-shadow:
      0 2px 6px #1f340d0a,
      0 13px 35px #0d2f0c14;
    z-index: -1;
  }
  :where(&) .paper::before {
    transform: rotate(-5deg);
    background: #eff0e5;
    z-index: -2;
  }
  :where(&) .paper h3 {
    margin-bottom: 1em;
    font-size: clamp(24px, 2.18vw, 32px);
    letter-spacing: -0.046em;
  }
  :where(&) .paper h3::after {
    content: '';
    height: 1.1em;
    width: 4.6em;
    position: absolute;
    left: 36%;
    top: -0.53em;
    transform: rotate(-7deg);
    background: #ebdca5ac;
    clip-path: polygon(
      0 0,
      100% 1%,
      99% 18%,
      100% 27%,
      99% 63%,
      100% 98%,
      1% 100%,
      2% 73%,
      0% 61%,
      1% 27%
    );
  }
  :where(&) .rule {
    display: flex;
    align-items: center;
    gap: 0.65em;
    border-top: 1px solid #20341b20;
    padding-block: 0.66em;
    font-size: clamp(16px, 1.41vw, 21px);
  }
  :where(&) .rule:last-child {
    border-bottom: 1px solid #20341b20;
  }
  :where(&) .rule svg {
    width: 1.15em;
    height: 1.15em;
    stroke-width: 1.8;
    color: #53634e;
  }
  :where(&) .rule b {
    margin-left: auto;
    font-size: 1.2em;
    color: #3b781f;
    line-height: 1.26;
    min-width: 2.25em;
    text-align: center;
    border-radius: var(--radius-input);
  }
  :where(&) .rule .loss {
    color: #b64538;
  }
  :where(&) .rule.favorite b {
    background: #d9f3a5;
    transform: rotate(-4deg);
  }
  :where(&) .paper .ink {
    color: #3a6333;
    margin-top: 1em;
    font-size: clamp(23px, 2.05vw, 32px);
    transform: rotate(-2.8deg);
  }
  :where(&) .impact {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 1.15em;
    font-size: clamp(15px, 1.3vw, 20px);
    line-height: 1.32;
    color: var(--muted);
  }
  :where(&) .impact svg {
    width: 3.2em;
    stroke-width: 2;
  }
  :where(&) .impact b {
    color: var(--green);
    font-size: 1.47em;
    letter-spacing: -0.05em;
    min-width: 3.7em;
  }
  @media ${TABLET_MEDIA} {
    & {
      grid-template-columns: 48% 47%;
    }
    :where(&) .sheet-demo {
      padding: 0 1%;
      margin-left: -2%;
    }
    :where(&) .priorities button {
      padding-inline: 1em;
    }
    :where(&) .paper {
      padding: 24px;
    }
    :where(&) .paper .ink {
      font-size: 21px;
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
    :where(&) .sheet-demo {
      margin: 30px 0 0;
      padding: 0 1%;
    }
    & h2 + p {
      margin-top: 1.4em;
    }
    :where(&) .paper {
      padding: clamp(22px, 6.7vw, 35px);
    }
    :where(&) .paper h3 {
      font-size: clamp(22px, 6vw, 30px);
    }
    :where(&) .paper .ink {
      font-size: clamp(20px, 5.7vw, 26px);
    }
    :where(&) .impact {
      gap: 0.65em;
    }
    :where(&) .impact svg {
      width: 2.7em;
    }
  }
  @media ${COMPACT_MEDIA} {
    :where(&) .impact {
      font-size: var(--text-label);
    }
    :where(&) .impact svg {
      width: 2.1em;
    }
    :where(&) .rule {
      font-size: var(--text-control);
    }
    :where(&) .paper {
      padding-inline: 17px;
    }
  }
  :where(&) .impact b {
    flex-shrink: 0;
  }
  :where(&) .priorities button {
    padding-inline: 0.94em;
  }
  @media ${DESKTOP_MEDIA} and ${TABLET_MEDIA} {
    :where(&) .priorities button {
      padding-inline: 0.72em;
    }
  }
  @media ${MOBILE_MEDIA} {
    :where(&) .priorities button {
      padding-inline: 0.68em;
    }
  }
`;
