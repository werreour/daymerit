import { DESKTOP_MEDIA, MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';

export const modalRoot = css`
  position: fixed;
  inset: 0;
  z-index: 40;
  display: grid;
  place-items: center;
  padding: 20px;

  &[data-sheet-closing='true'] {
    pointer-events: none;
  }

  @media ${MOBILE_MEDIA} {
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding: 0;
  }
`;

export const modalRootTop = css`
  z-index: 60;
`;

export const ModalBackdrop = styled.div`
  position: fixed;
  inset: 0;
  background: var(--dark-scrim, rgba(22, 37, 25, 0.34));
  touch-action: none;
  opacity: 0;
  will-change: opacity;
  transition: opacity 190ms ease;

  .${modalRoot}[data-shown='true'][data-sheet-closing='false'][data-backdrop-owner='true'] & {
    opacity: 1;
  }

  .${modalRoot}[data-backdrop-instant='true'][data-backdrop-owner='true'] & {
    opacity: 1;
    transition: none;
  }

  .${modalRoot}[data-backdrop-owner='false'] & {
    opacity: 0;
    transition: none;
  }

  @media ${DESKTOP_MEDIA} {
    .${modalRoot}[data-sheet-closing='true'] & {
      transition: opacity 150ms ease-in;
    }
  }

  @media ${MOBILE_MEDIA} {
    transition: opacity 260ms ease;
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none;
  }
`;

export const ModalSurface = styled.div`
  position: relative;
  z-index: 1;
  outline: none;
  opacity: 0;
  contain: layout style;
  transform: translate3d(0, 10px, 0) scale(0.98);
  transition:
    transform 200ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 170ms ease;
  will-change: transform;

  .${modalRoot}[data-shown='true'] & {
    opacity: 1;
    transform: translate3d(0, 0, 0) scale(1);
  }

  .${modalRoot}[data-sheet-closing='true'] & {
    opacity: 0;
    transform: translate3d(0, 10px, 0) scale(0.98);
    transition:
      transform 170ms ease-in,
      opacity 150ms ease-in;
    pointer-events: none;
  }

  @media ${MOBILE_MEDIA} {
    opacity: 1;
    transform: translate3d(0, 100%, 0);
    transition: transform 340ms cubic-bezier(0.22, 1, 0.36, 1);

    .${modalRoot}[data-shown='true'] & {
      opacity: 1;
      transform: translate3d(0, 0, 0);
    }

    .${modalRoot}[data-sheet-closing='true'] & {
      opacity: 1;
      transform: translate3d(0, 100%, 0);
      transition: transform 260ms cubic-bezier(0.32, 0.72, 0, 1);
      pointer-events: none;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none !important;
    opacity: 1 !important;
  }
`;
