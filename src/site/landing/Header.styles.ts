import { BrandLink, IconButton } from './Navigation.styles.js';
import { COMPACT_MEDIA, MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';

export const HeaderSection = styled.header`
  &,
  :where(&) nav,
  :where(&) .tools,
  :where(&) .login {
    display: flex;
    align-items: center;
  }
  & {
    height: clamp(88px, 8.2vw, 126px);
    justify-content: space-between;
    font-size: clamp(14px, 1.17vw, 17px);
    font-weight: 540;
    position: relative;
    z-index: 4;
  }
  :where(&) nav {
    gap: clamp(12px, 1.36vw, 22px);
  }
  :where(&) nav a:hover {
    text-decoration: underline;
    text-underline-offset: 0.28em;
  }
  :where(&) .tools {
    gap: var(--space-1-5);
  }
  :where(&) #menu,
  .dark :where(&) .night,
  :root:not(.dark) :where(&) .day,
  .paused :where(&) .pause,
  :root:not(.paused) :where(&) .play {
    display: none;
  }
  :where(&) .login {
    gap: 0.42em;
    justify-content: center;
    padding: 0.68em 1.06em;
    min-height: var(--icon-button-size);
    border-radius: 48px;
    background: var(--pale);
    font-weight: 615;
    margin-left: 0.45em;
  }
  :where(&) .login svg {
    transform: rotate(-45deg);
    width: 1em;
    height: 1em;
    stroke-width: 2.4;
  }
  :where(&) .login:hover {
    background: var(--lime);
    color: #15271f;
  }
  @media (min-width: 981px) and (max-height: 820px) {
    & {
      height: 92px;
    }
  }
  @media (max-width: 1160px) {
    :where(&) #menu {
      display: flex;
    }
    :where(&) .login {
      background: none;
      margin-left: 0;
      padding-inline: 0.7em;
    }
    :where(&) nav {
      display: none;
      position: absolute;
      top: calc(100% - 8px);
      right: 0;
      width: min(100%, 365px);
      background: var(--white);
      box-shadow: 0 18px 54px #001c1224;
      border: 1px solid var(--line);
      padding: 16px;
      border-radius: var(--radius-sheet);
      align-items: stretch;
    }
    :where(&) nav.expanded {
      display: grid;
      gap: 0;
    }
    :where(&) nav a {
      padding: 0.75em 0.9em;
      font-size: var(--text-body);
    }
  }
  @media ${MOBILE_MEDIA} {
    & {
      height: 80px;
    }
    :where(&) #menu {
      border: 0;
      width: 32px;
    }
    :where(&) .login svg {
      display: none;
    }
    :where(&) .login {
      padding-inline: 7px;
    }
  }
  @media ${COMPACT_MEDIA} {
    :where(&) #menu {
      width: 27px;
    }
  }
  :where(&) .compact-login {
    display: none;
  }
  & .tools,
  & ${BrandLink} {
    flex: none;
  }
  & {
    gap: var(--space-3);
  }
  @media ${MOBILE_MEDIA} {
    :where(&) .tools {
      gap: 5px;
    }
  }
  @media (max-width: 530px) {
    :where(&) .login {
      display: none;
    }
    :where(&) .compact-login {
      display: block;
      color: var(--green);
    }
    :where(&) .tools {
      gap: var(--space-1);
    }
    & {
      gap: 3px;
    }
  }
  @media (max-width: 350px) {
    :where(&) .tools {
      gap: 2px;
    }
    :where(&) .tools ${IconButton} {
      width: 32px;
      height: 34px;
    }
  }
`;
