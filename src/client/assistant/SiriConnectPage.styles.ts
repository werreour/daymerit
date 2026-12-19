import { NARROW_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';

export const siriTabEqual = css`
  && {
    flex: 1 1 0;
  }
`;

export const SiriCard = styled.section`
  border: 1px solid var(--control-line);
  border-radius: 18px;
  padding: 24px;
  background: var(--surface);
  overflow: hidden;

  @media ${NARROW_MEDIA} {
    padding: 20px;
  }
`;

export const SiriHero = styled.div`
  margin-bottom: 20px;
  border-radius: 15px;
  border: 1px solid var(--dark-line, #dbe4d5);
  background: var(--inset-bg);
  overflow: hidden;
  aspect-ratio: 16 / 9;
  box-shadow:
    0 1px 2px rgba(23, 40, 29, 0.05),
    0 10px 26px rgba(23, 40, 29, 0.07);

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    filter: var(--guide-poster-filter, none);
  }
`;

export const SiriControlsWrap = styled.div`
  margin-bottom: 4px;
`;

export const SetupExample = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr));
  justify-items: center;
  row-gap: var(--space-2);
  width: min(100%, 460px);
  margin: 16px auto 0;

  img {
    width: 100%;
    max-width: 310px;
    aspect-ratio: 1 / 2;
    object-fit: cover;
    object-position: left;
  }

  img:last-child {
    object-position: right;
  }
`;

export const siriStepBody = css`
  padding: 0 0 18px 36px;
  color: var(--muted);
  font-size: var(--text-label);
  line-height: 1.6;
  line-break: strict;
  text-wrap: pretty;

  p {
    margin: 0;
  }

  p + p,
  p + a,
  a + p {
    margin-top: 12px;
  }
`;
