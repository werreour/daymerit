import { CallToAction } from './Navigation.styles.js';
import { MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';

export const InvitationSection = styled.section`
  & p {
    color: #c4d6c6;
    font-size: clamp(14px, 1.15vw, 18px);
    margin-top: 1.1em;
  }
  & {
    --focus-ring: #609bf8;
    background: var(--evening);
    color: #f7f8ef;
    overflow: hidden;
  }
  & .split {
    grid-template-columns: 55% 38%;
  }
  & .split > div {
    padding-block: clamp(60px, 6.6vw, 104px);
  }
  & h2 {
    font-size: clamp(48px, 5.5vw, 81px);
  }
  & ${CallToAction} {
    font-size: clamp(16px, 1.4vw, 20px);
    background: var(--lime);
    color: #12291c;
    margin-top: 1.8em;
  }
  & [data-action='bottom'] svg {
    transform: rotate(-90deg);
  }
  & .peek {
    align-self: end;
    width: 95%;
    justify-self: center;
  }
  @media ${MOBILE_MEDIA} {
    & .split {
      grid-template-columns: 1fr;
      gap: 0;
    }
    & .split {
      max-width: 520px;
      margin-inline: auto;
    }
    & h2 {
      font-size: clamp(35px, 10.2vw, 52px);
      line-height: 1.03;
    }
    & p {
      margin-inline: auto;
    }
    & .split {
      text-align: center;
    }
    & .split > div {
      padding: 54px 0 0;
    }
    & ${CallToAction} {
      margin-top: 24px;
    }
    & .peek {
      width: min(73%, 310px);
      margin-top: 24px;
    }
  }
  :where(&) #finish-title {
    text-wrap: balance;
  }
`;
