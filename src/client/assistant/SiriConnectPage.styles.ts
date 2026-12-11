import { css } from '@linaria/core';

export const siriTabEqual = css`
  && {
    flex: 1 1 0;
  }
`;

export const siriCard = css`
  border: 1px solid #e0e7dc;
  border-radius: 18px;
  padding: 24px;
  background: #fff;
  overflow: hidden;

  @media (max-width: 420px) {
    padding: 20px;
  }
`;

export const siriHero = css`
  margin-bottom: 20px;
  border-radius: 15px;
  border: 1px solid #dbe4d5;
  background: #f5f7f2;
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
  }
`;

export const siriControlsWrap = css`
  margin-bottom: 4px;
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
