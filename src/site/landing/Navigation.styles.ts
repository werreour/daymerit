import { styled } from '@linaria/react';
import { MOBILE_MEDIA, TABLET_MEDIA, COMPACT_MEDIA } from '../../browser/styles/breakpoints.js';

export const BrandLink = styled.a`
  display: flex;
  align-items: center;
  font-size: clamp(24px, 2.1vw, 32px);
  font-weight: 780;
  letter-spacing: -0.055em;
  gap: 0.32em;
  line-height: 1;
  & img {
    width: 1.36em;
    height: auto;
  }
  @media ${MOBILE_MEDIA} {
    font-size: 23px;
  }
  @media ${COMPACT_MEDIA} {
    font-size: 20px;
  }
  @media (max-width: 530px) {
    font-size: clamp(18px, 5.6vw, 23px);
  }
  @media (max-width: 350px) {
    font-size: var(--text-heading);
  }
`;

export const IconButton = styled.button`
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--icon-button-size);
  height: var(--icon-button-size);
  border-radius: 50%;
  border: 1px solid var(--line);
  font-size: var(--text-body);
  &:hover {
    background: var(--line);
  }
  @media ${MOBILE_MEDIA} {
    height: 38px;
    width: 38px;
    font-size: var(--text-control);
  }
  @media ${COMPACT_MEDIA} {
    width: 34px;
    height: 34px;
  }
`;

export const CallToAction = styled.a`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 1.1em;
  background: var(--ink);
  color: var(--paper);
  font-weight: 610;
  border-radius: 50px;
  padding: 0.98em 1.6em;
  &:hover {
    transform: translateY(-3px);
    box-shadow: 0 6px 16px #0e241314;
  }
  &:active {
    transform: translateY(1px);
  }
  @media ${TABLET_MEDIA} {
    padding: 0.96em 1.25em;
    gap: 0.7em;
  }
`;

export const SkipLink = styled.a`
  position: absolute;
  top: -200px;
  left: 1em;
  padding: 0.6em 1em;
  color: var(--paper);
  background: var(--ink);
  z-index: 10;
  &:focus {
    top: 1em;
  }
`;
