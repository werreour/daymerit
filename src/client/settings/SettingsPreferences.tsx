import { Icon } from '../ui/IconLibrary.js';
import {
  languageOptions,
  SettingsLanguage,
  SettingsLanguageValue,
} from './SettingsPreferences.styles.js';
import { cx } from '@linaria/core';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { type Profile } from '../api/account.js';
import { languages, t } from '../i18n/register.js';
import { useLanguagePersistence } from '../i18n/useLanguagePersistence.js';
import { navigationStore } from '../stores/index.js';
import { icon } from '../ui/controls.styles.js';
import { languageListMotion } from '../../browser/ui/LanguagePickerMenu.styles.js';
import { type AbortLifetime } from '../ui/useAbortLifetime.js';
import { group, GroupLabel, LinkRow, RowCopy } from './SettingsDialog.styles.js';
import { CalendarSettings } from './CalendarSettings.js';
import { TargetSettings, targetSummary } from './TargetSettings.js';

import { LanguageOptions } from '../../browser/ui/LanguageOptions.js';
export function LanguageSection({
  language,
  open,
  onError,
}: {
  language: string;
  open: boolean;
  onError: (error: unknown) => void;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const { languageSaving: saving, selectLanguage: onSelect } = useLanguagePersistence({
    accountId: null,
    onError,
  });
  useLayoutEffect(() => {
    if (open && detailsRef.current) {
      detailsRef.current.open = true;
    }
  }, [open]);
  const activeName = languages[language]?.[0] ?? '';
  return (
    <SettingsLanguage ref={detailsRef} id="settings-language">
      <summary>
        <span>{t('Language')}</span>
        <SettingsLanguageValue id="settings-language-value">{activeName}</SettingsLanguageValue>
        <Icon name="down" />
      </summary>
      <div
        id="language-options"
        class={cx(languageOptions, languageListMotion)}
        role="radiogroup"
        aria-label={t('Calendar language')}
      >
        <LanguageOptions current={language} saving={saving} onSelect={onSelect} />
      </div>
    </SettingsLanguage>
  );
}

function SettingsLink({
  id,
  symbol,
  title,
  subtitle,
  subtitleId,
  onClick,
}: {
  id: string;
  symbol: string;
  title: string;
  subtitle?: string;
  subtitleId?: string;
  onClick: () => void;
}) {
  return (
    <LinkRow type="button" id={id} onClick={onClick}>
      <svg class={icon} aria-hidden="true">
        <use href={symbol} />
      </svg>
      <RowCopy>
        <span>{title}</span>
        {subtitle && <span id={subtitleId}>{subtitle}</span>}
      </RowCopy>
      <Icon name="next" />
    </LinkRow>
  );
}

export function SettingsHelp({ lifetime }: { lifetime: AbortLifetime }) {
  return (
    <>
      <GroupLabel>{t('Help and about')}</GroupLabel>
      <SettingsLink
        id="settings-replay-first-day"
        symbol="#icon-replay"
        title={t('Replay tour')}
        onClick={() => {
          if (lifetime.isActive()) {
            navigationStore.restartFirstDay();
          }
        }}
      />
    </>
  );
}

export function Preferences({
  profile,
  navigate,
}: { navigate: (page: SettingsPage) => void } & { profile: Profile }) {
  return (
    <div class={group} id="settings-connections-section">
      <SettingsLink
        id="calendar-toggle"
        symbol="#icon-settings-calendar"
        title={t('Date and time formats')}
        subtitle={t('Time zone and first day of the week')}
        onClick={() => navigate('calendar')}
      />
      <SettingsLink
        id="target-toggle"
        symbol="#icon-settings-target"
        title={t('Point target')}
        subtitleId="target-summary"
        subtitle={targetSummary(profile)}
        onClick={() => navigate('target')}
      />
      <SettingsLink
        id="settings-connections-link"
        symbol="#icon-connections"
        title={t('Connections')}
        subtitle={t('Messengers, Siri, and AI assistants')}
        onClick={() => navigate('connections')}
      />
    </div>
  );
}

export function PreferenceForms({
  profile,
  open,
  page,
  navigate,
  onError,
  calendarSave,
  targetSave,
}: {
  open: boolean;
  page: SettingsPage;
  navigate: (page: SettingsPage) => void;
  calendarSave: ReturnType<typeof usePendingSave>;
  targetSave: ReturnType<typeof usePendingSave>;
  profile: Profile;
  onError: (error: unknown) => void;
}) {
  const fields = { profile, open, onError };
  if (page === 'calendar') {
    return <CalendarSettings {...fields} {...calendarSave} close={() => navigate('index')} />;
  }
  if (page === 'target') {
    return <TargetSettings {...fields} {...targetSave} />;
  }
  return null;
}

// The dialog body unmounts on Close. Keep pending saves scoped to the account
// outside it so reopening cannot overwrite a change that is still in flight.
export function usePendingSave(account: string) {
  const [owner, setOwner] = useState<string | null>(null);
  return {
    saving: owner === account,
    setSaving: (pending: boolean) =>
      setOwner((current) => (pending ? account : current === account ? null : current)),
  };
}

export type SettingsPage = 'calendar' | 'target' | 'index' | 'connections';
