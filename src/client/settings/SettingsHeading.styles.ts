import { MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';

export const HeadingContainer = styled.div`
  position: sticky;
  top: 0;
  margin: 0 calc(-1 * var(--settings-padding));
  padding: 20px var(--settings-padding) 14px;
  background: var(--settings-bg);
  z-index: 2;

  @media ${MOBILE_MEDIA} {
    padding-block: 12px;
  }
  @media (max-width: 360px), ${MOBILE_MEDIA} and (max-height: 740px) {
    padding-block: 8px;
  }
`;

export const SettingsHeadingRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);

  h2 {
    flex: 1;
    overflow-wrap: anywhere;
    line-height: 1.15;
    margin: 0;
    font-size: 26px;
  }
`;

export const Back = styled.button`
  && {
    width: var(--control-size);
    height: var(--control-size);
    margin-left: -12px;
    flex: none;
    color: var(--positive);
    background: transparent;
  }
  svg {
    width: 24px;
    height: 24px;
  }
  + h2 {
    font-size: 21px;
  }
`;

export const SettingsErrorBanner = styled.p`
  margin: 10px 0 0;
  padding: 10px 12px;
  border-radius: var(--radius-button);
  background: var(--danger-soft);
  font-size: var(--text-small);
  line-height: 1.45;
`;
