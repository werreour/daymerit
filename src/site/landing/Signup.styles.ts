import { styled } from '@linaria/react';
import { MOBILE_MEDIA, TABLET_MEDIA } from '../../browser/styles/breakpoints.js';
import { Swoosh } from './Typography.styles.js';

export const Channel = styled.a`
  display: flex;
  align-items: center;
  gap: 0.72em;
  min-height: clamp(56px, 4.3vw, 67px);
  font-size: clamp(17px, 1.35vw, 21px);
  font-weight: 550;
  padding: 0 1em;
  --icon-cutout: var(--pale);
  &:first-child {
    background: var(--ink);
    color: var(--paper);
    --icon-cutout: var(--ink);
    border-radius: 60px;
    min-height: clamp(58px, 4.8vw, 72px);
    font-size: clamp(18px, 1.45vw, 22px);
    font-weight: 620;
    margin-bottom: 10px;
  }
  & svg {
    width: 1.12em;
    height: 1.12em;
  }
  & .brand-mark {
    stroke: none;
  }
  & .arrow {
    margin-left: auto;
    width: 1em;
    height: 1em;
  }
  &:not(:last-child) .arrow {
    transform: rotate(-40deg);
  }
  @media (hover: hover) {
    &:hover {
      transform: translateY(-2px);
      text-decoration: underline;
      text-underline-offset: 0.2em;
    }
  }
  &:nth-child(n + 3) {
    border-top: 1px solid var(--line);
  }
  @media ${MOBILE_MEDIA} {
    &:not(:first-child) {
      justify-content: center;
      padding: 0 0.22em;
      min-height: 48px;
      font-size: clamp(14px, 3.8vw, 17px);
      gap: 0.4em;
      border-top: none;
    }
    &:not(:first-child) .arrow {
      display: none;
    }
    &:first-child {
      grid-column: 1/-1;
      justify-content: center;
      min-height: 56px;
      margin-bottom: 5px;
      font-size: 17px;
    }
    &:first-child .arrow {
      margin-left: 0;
    }
  }
`;
export const SignupSection = styled.section`
  background: var(--pale);
  scroll-margin-top: calc(-1 * var(--anchor-offset));
  &:focus {
    outline: none;
  }
  & .signup-layout {
    display: grid;
    grid-template-columns: 47% 47%;
    column-gap: 6%;
    align-content: center;
    max-width: 1180px;
    padding-block: clamp(54px, 5.1vw, 82px);
  }
  & img {
    grid-column: 1;
    grid-row: 1;
    width: 100%;
    max-width: 550px;
    align-self: center;
    height: auto;
    aspect-ratio: 1;
  }
  & h2 {
    align-self: center;
    font-size: clamp(39px, 4.2vw, 62px);
  }
  & ${Swoosh} {
    bottom: -0.24em;
    left: 35%;
    width: 65%;
  }
  & p {
    font-size: clamp(17px, 1.4vw, 20px);
    margin: 24px 0 28px;
    max-width: 39ch;
    line-height: 1.42;
    align-self: center;
  }
  & .methods {
    width: 100%;
    max-width: 490px;
    align-self: start;
  }
  & .signup-copy {
    align-self: center;
  }
  @media ${TABLET_MEDIA} {
    & .signup-layout {
      grid-template-columns: 42% 52%;
    }
  }
  @media ${MOBILE_MEDIA} {
    & .signup-layout {
      grid-template-columns: 47% 53%;
      gap: 0;
      grid-template-rows: auto auto;
      max-width: 480px;
      padding-block: clamp(38px, 6svh, 58px) 25px;
    }
    & .signup-copy {
      display: contents;
    }
    & img {
      grid-row: 1;
      align-self: center;
      width: 108%;
      margin-left: -9%;
    }
    & h2 {
      grid-column: 2;
      grid-row: 1;
      font-size: clamp(30px, 9.25vw, 48px);
      align-self: center;
      line-height: 1.03;
      overflow-wrap: break-word;
    }
    & p {
      grid-column: 1/-1;
      margin: 18px 0 21px;
      font-size: 17px;
      max-width: none;
      & span {
        display: block;
      }
      text-align: center;
    }
    & .methods {
      grid-column: 1/-1;
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      align-items: center;
    }
  }
`;
