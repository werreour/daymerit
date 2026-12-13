import { css } from '@linaria/core';

export const siriTabEqual = css`
  && {
    flex: 1 1 0;
  }
`;

export const siriCard = css`
  border: 1px solid var(--dark-line, #e0e7dc);
  border-radius: 18px;
  padding: 24px;
  background: var(--surface);
  overflow: hidden;

  @media (max-width: 420px) {
    padding: 20px;
  }
`;

export const siriHero = css`
  margin-bottom: 20px;
  border-radius: 15px;
  border: 1px solid var(--dark-line, #dbe4d5);
  background: var(--dark-base, #f5f7f2);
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

export const siriControlsWrap = css`
  margin-bottom: 4px;
`;

export const setupExample = css`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr));
  justify-items: center;
  row-gap: 8px;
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
  font-size: 14px;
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
