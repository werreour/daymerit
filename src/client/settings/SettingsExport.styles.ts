import { styled } from '@linaria/react';
import { SettingsRowButton } from './SettingsDialog.styles.js';

export const DataExportButton = styled(SettingsRowButton)`
  background: transparent;
  @media (hover: hover) {
    &:hover {
      color: var(--positive);
    }
  }
`;

export const ExportStatus = styled.p`
  margin: 0 14px 12px 45px;
  &:empty {
    display: none;
  }
`;
