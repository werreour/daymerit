import { css } from '@linaria/core';

export const languageDisclosure = css`
  /* Chromium keeps animations alive when closed details only hide their contents. */
  &:not([open])::details-content {
    display: none;
  }
`;

export const languageListMotion = css`
  @media (prefers-reduced-motion: no-preference) {
    animation: language-menu-appear 140ms ease-out;

    details:not([open]) > & {
      animation: none;
    }
  }

  @keyframes language-menu-appear {
    from {
      opacity: 0;
      transform: translateY(-4px);
    }
  }
`;
