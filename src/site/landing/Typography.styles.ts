import { styled } from '@linaria/react';
import { MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';

export const Eyebrow = styled.div`
  display: flex;
  align-items: center;
  font-size: clamp(15px, 1.3vw, 20px);
  color: var(--green);
  font-weight: 605;
  gap: 0.55em;
  letter-spacing: -0.02em;
  & svg {
    width: 1.09em;
    height: 1.09em;
  }
  @media ${MOBILE_MEDIA} {
    justify-content: center;
  }
`;

export const Note = styled.p`
  font-size: 0.83em;
  line-height: 1.4;
`;

export const MarkedText = styled.span`
  position: relative;
  display: inline-block;
  isolation: isolate;
`;

export const Swoosh = styled.svg`
  position: absolute;
  left: 0;
  bottom: -0.16em;
  width: 100%;
  height: 0.2em;
  z-index: -1;
  stroke: none;
  fill: var(--mark);
  overflow: visible;
`;

export const SymbolLibrary = styled.svg`
  width: 0;
  height: 0;
  position: absolute;
  overflow: hidden;
`;

export const HiddenLabel = styled.span`
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
`;
