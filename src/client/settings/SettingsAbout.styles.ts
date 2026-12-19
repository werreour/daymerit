import { styled } from '@linaria/react';
import { sourceLink } from '../ui/controls.styles.js';

export const FooterContainer = styled.footer`
  margin-top: 0;
  padding-top: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  column-gap: var(--space-4);
  font-size: var(--text-small);

  .${sourceLink} {
    margin-top: 0;
    min-height: var(--control-size);
  }
`;
