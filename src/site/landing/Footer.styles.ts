import { BrandLink, IconButton } from './Navigation.styles.js';
import { MOBILE_MEDIA, TABLET_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';

export const FooterSection = styled.footer`
  :where(&) .links,
  & .wrap {
    display: flex;
    align-items: center;
  }
  :where(&) .links a:hover {
    text-decoration: underline;
    text-underline-offset: 0.28em;
  }
  & {
    background: var(--evening);
    color: #f7f8ef;
    overflow: hidden;
  }
  & .wrap {
    padding-block: 2.4em;
    border-top: 1px solid #fff3;
    justify-content: space-between;
    font-size: clamp(14px, 1.2vw, 17px);
  }
  & ${BrandLink} {
    font-size: 1.45em;
  }
  :where(&) .links {
    gap: 1.6em;
    color: #d4dfd4;
  }
  :where(&) .legal-links {
    display: flex;
    justify-content: center;
    flex-wrap: wrap;
    gap: inherit;
  }
  & ${IconButton} {
    border-color: #ffffff40;
    transform: rotate(180deg);
  }
  @media ${TABLET_MEDIA} {
    :where(&) .links {
      gap: 1em;
    }
  }
  @media ${MOBILE_MEDIA} {
    & .wrap {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 27px;
    }
    :where(&) .links {
      grid-row: 2;
      grid-column: 1/3;
      flex-wrap: wrap;
      row-gap: var(--space-3);
      column-gap: 18px;
    }
  }
  & .links {
    flex-wrap: wrap;
    justify-content: center;
    row-gap: var(--space-3);
  }
`;
