import { DataExportButton, ExportStatus } from './SettingsExport.styles.js';
import { SUPPORT_EMAIL } from '../../browser/site.js';
import { cx } from '@linaria/core';
import { useCallback, useLayoutEffect, useState } from 'preact/hooks';
import { type Profile } from '../api/account.js';
import { errorMessage } from '../api/transport.js';
import { t } from '../i18n/register.js';
import { icon } from '../ui/controls.styles.js';
import { isAbortError, useAbortLifetime, type AbortLifetime } from '../ui/useAbortLifetime.js';
import { downloadMarkdownExport } from './data-export.js';
import { dialogError, dialogNote } from '../ui/Dialog.styles.js';
import { RowCopy } from './SettingsDialog.styles.js';

function useDataExportAction(profile: Profile | null, openLifetime: AbortLifetime) {
  const [exporting, setExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState('');

  const resetExport = useCallback(() => {
    setExporting(false);
    setExportStatus('');
  }, []);

  const handleDataExport = async () => {
    if (exporting || !profile) {
      return;
    }
    const signal = openLifetime.getSignal();
    if (signal.aborted) {
      return;
    }
    const accountId = profile.id;
    setExporting(true);
    setExportStatus('');
    try {
      await downloadMarkdownExport(accountId, signal);
    } catch (error) {
      if (!signal.aborted && !isAbortError(error)) {
        setExportStatus(t(errorMessage(error), { email: SUPPORT_EMAIL }));
      }
    } finally {
      if (!signal.aborted) {
        setExporting(false);
      }
    }
  };

  return { exporting, exportStatus, resetExport, handleDataExport };
}

export function DataSection({ profile, open }: { profile: Profile; open: boolean }) {
  const lifetime = useAbortLifetime(open);
  const { exporting, exportStatus, resetExport, handleDataExport } = useDataExportAction(
    profile,
    lifetime,
  );
  useLayoutEffect(() => {
    if (open) {
      resetExport();
    }
  }, [open, resetExport]);
  const onExport = () => void handleDataExport();
  return (
    <section>
      <DataExportButton
        id="download-data"
        type="button"
        disabled={exporting}
        onClick={onExport}
        aria-labelledby="download-title"
        aria-describedby="download-description"
      >
        <svg class={icon} viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
        </svg>
        <RowCopy>
          <span id="download-title">
            {t(exporting ? 'Preparing download…' : 'Download my data')}
          </span>
          <span id="download-description">
            {t('Activities and scoring guide as Markdown files in a ZIP.')}
          </span>
        </RowCopy>
      </DataExportButton>
      <ExportStatus id="export-status" class={cx(dialogNote, dialogError)} role="alert">
        {exportStatus}
      </ExportStatus>
    </section>
  );
}
