import { CallToAction } from './Navigation.styles.js';
import {
  COMPACT_MEDIA,
  DESKTOP_MEDIA,
  MOBILE_MEDIA,
  TABLET_MEDIA,
} from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';

export const HeroSection = styled.section`
  :where(&) .actions,
  :where(&) .more {
    display: flex;
    align-items: center;
  }
  :where(&) .more:hover {
    text-decoration: underline;
    text-underline-offset: 0.28em;
  }
  & {
    display: grid;
    align-items: center;
  }
  & {
    grid-template-columns: 54% 46%;
    min-height: clamp(640px, 76svh, 880px);
    padding: clamp(16px, 3.8vh, 64px) 0 clamp(58px, 6.6vw, 114px);
  }
  :where(&) .intro {
    z-index: 1;
  }
  :where(&) .intro p {
    font-size: clamp(18px, 1.65vw, 24px);
    max-width: 34ch;
    line-height: 1.39;
  }
  :where(&) .actions {
    margin-top: clamp(26px, 2.8vw, 44px);
    gap: clamp(22px, 2.35vw, 36px);
    font-size: clamp(16px, 1.26vw, 19px);
    font-weight: 580;
  }
  :where(&) .more {
    gap: 0.46em;
  }
  :where(&) .more svg {
    width: 1em;
    height: 1em;
    stroke-width: 2.3;
  }
  :where(&) .portrait {
    position: relative;
    justify-self: center;
    display: grid;
    place-items: center;
    width: 115%;
    max-width: 695px;
  }
  :where(&) .caption {
    position: absolute;
    left: 65%;
    top: 10%;
    color: var(--green);
    transform: rotate(6deg);
    white-space: nowrap;
    font-size: clamp(23px, 2.33vw, 35px);
  }
  :where(&) .caption svg {
    position: absolute;
    width: 60%;
    height: auto;
    left: -32%;
    top: 89%;
    transform: rotate(-14deg);
    stroke-width: 3;
  }
  @media (min-width: 981px) and (max-height: 820px) {
    & {
      min-height: 0;
      padding: 12px 0 55px;
    }
    :where(&) .portrait {
      max-width: clamp(490px, 72svh, 636px);
    }
  }
  @media (max-width: 1110px) {
    & {
      min-height: auto;
    }
    :where(&) .intro p {
      max-width: 33ch;
    }
  }
  @media ${TABLET_MEDIA} {
    & {
      padding-block: 40px 72px;
    }
    :where(&) .actions {
      gap: 17px;
      font-size: var(--text-control);
    }
    :where(&) .caption {
      left: 63%;
      font-size: 2.55vw;
    }
  }
  @media ${MOBILE_MEDIA} {
    & {
      grid-template-columns: 1fr;
      gap: 0;
    }
    & {
      text-align: center;
      padding: clamp(25px, 5.6svh, 52px) 0 clamp(24px, 4vh, 44px);
    }
    :where(&) .actions {
      justify-content: center;
    }
    :where(&) .intro p {
      font-size: clamp(16px, 4.42vw, 20px);
      margin: auto;
      max-width: 33ch;
      text-wrap: balance;
    }
    :where(&) .actions {
      margin-top: 24px;
      gap: 22px;
    }
    :where(&) .portrait {
      width: min(97%, 49svh, 412px);
      margin-top: 17px;
    }
    :where(&) .caption {
      left: 65%;
      top: 9%;
      font-size: clamp(18px, 4.6vw, 24px);
    }
  }
  @media ${COMPACT_MEDIA} {
    :where(&) .actions {
      font-size: var(--text-label);
      gap: 13px;
    }
    :where(&) .more {
      white-space: nowrap;
    }
    :where(&) .actions ${CallToAction} {
      padding: 0.92em 1em;
    }
    :where(&) .more {
      gap: 0.2em;
    }
  }
  @media (max-width: 350px) {
    :where(&) .actions .more {
      font-size: var(--text-small);
    }
    :where(&) .actions {
      gap: 9px;
    }
    :where(&) .actions .more svg {
      display: none;
    }
  }
  :where(&) #headline {
    text-wrap: balance;
  }
  :lang(zh) :where(&) #headline,
  :lang(ja) :where(&) #headline {
    line-height: 1.14;
  }
  @media ${DESKTOP_MEDIA} {
    :where(&) #headline:lang(es) {
      font-size: min(6.6vw, 94px);
    }
  }
`;
