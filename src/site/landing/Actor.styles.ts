import { styled } from '@linaria/react';

export const AnimationFrame = styled.figure`
  & {
    display: grid;
    position: relative;
    width: 100%;
  }
  & > * {
    display: block;
    grid-area: 1/1;
    width: 100%;
    height: auto;
    min-width: 0;
  }
  & video {
    opacity: 0;
  }
  &.live video {
    opacity: 1;
  }
  &.live img {
    visibility: hidden;
  }
`;
