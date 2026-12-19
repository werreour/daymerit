import { Icon } from '../ui/IconLibrary.js';
import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  accountDeleteConfirmationPhrase,
  isValidAccountDeleteConfirmation,
} from '../../shared/account-api.js';
import { deleteAccount, type Profile } from '../api/account.js';
import { LocalizedText, t } from '../i18n/register.js';
import { sessionStore } from '../stores/index.js';
import { icon } from '../ui/controls.styles.js';
import { isAbortError, type AbortLifetime } from '../ui/useAbortLifetime.js';
import {
  DangerButton,
  DangerDisclosure,
  DangerSection,
  DangerTitle,
  DangerWarning,
  DeleteAccountForm,
} from './SettingsDelete.styles.js';

function useDeleteAccountAction(
  profile: Profile | null,
  signOut: () => Promise<void>,
  showError: (error: unknown) => void,
  accountLifetime: AbortLifetime,
) {
  const [confirmation, setConfirmation] = useState('');
  const [deleting, setDeleting] = useState(false);

  const resetDelete = useCallback(() => {
    setConfirmation('');
    setDeleting(false);
  }, []);

  const handleDeleteAccount = async (event: SubmitEvent) => {
    event.preventDefault();
    if (deleting || !profile || !isValidAccountDeleteConfirmation(confirmation)) {
      return;
    }
    const signal = accountLifetime.getSignal();
    if (signal.aborted) {
      return;
    }
    const accountId = profile.id;
    setDeleting(true);
    try {
      await deleteAccount({ confirmation, expectedAccount: accountId, signal });
      if (signal.aborted) {
        return;
      }
      await signOut().catch(() => sessionStore.refresh());
    } catch (error) {
      if (!signal.aborted && !isAbortError(error)) {
        showError(error);
      }
    } finally {
      if (!signal.aborted) {
        setDeleting(false);
      }
    }
  };

  return { confirmation, setConfirmation, deleting, resetDelete, handleDeleteAccount };
}

export function SettingsDelete({
  profile,
  open,
  language,
  signOut,
  onError,
  lifetime,
}: {
  profile: Profile;
  open: boolean;
  language: string;
  signOut: () => Promise<void>;
  onError: (error: unknown) => void;
  lifetime: AbortLifetime;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const { confirmation, setConfirmation, deleting, resetDelete, handleDeleteAccount } =
    useDeleteAccountAction(profile, signOut, onError, lifetime);
  useLayoutEffect(() => {
    if (open) {
      resetDelete();
      if (detailsRef.current) {
        detailsRef.current.open = false;
      }
    }
  }, [open, resetDelete]);
  return (
    <DeleteAccountSection
      detailsRef={detailsRef}
      confirmation={confirmation}
      deleting={deleting}
      language={language}
      onInput={setConfirmation}
      onSubmit={(event) => void handleDeleteAccount(event)}
    />
  );
}
function DeleteAccountSection({
  language,
  detailsRef,
  confirmation,
  deleting,
  onInput,
  onSubmit,
}: {
  language: string;
  detailsRef: { current: HTMLDetailsElement | null };
  confirmation: string;
  deleting: boolean;
  onInput: (value: string) => void;
  onSubmit: (event: SubmitEvent) => void;
}) {
  const requiredPhrase = accountDeleteConfirmationPhrase(language);
  const canSubmit = !deleting && isValidAccountDeleteConfirmation(confirmation);
  return (
    <DangerSection id="delete-account-settings" aria-labelledby="delete-account-heading">
      <DangerDisclosure ref={detailsRef} id="delete-account-details">
        <summary id="delete-account-toggle">
          <svg class={icon} viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 6h18M9 6V3h6v3m-10 0 1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13M10 10v7m4-7v7" />
          </svg>
          <DangerTitle id="delete-account-heading">{t('Delete account')}</DangerTitle>
          <Icon name="down" />
        </summary>
        <DeleteAccountForm id="delete-account-form" onSubmit={onSubmit}>
          <DangerWarning>
            {t(
              'This permanently deletes your account, activities, scoring guide, and connections. Download your data first if you want a copy.',
            )}
          </DangerWarning>
          <label htmlFor="delete-account-confirmation">
            <LocalizedText
              message="Type {phrase} to confirm."
              slots={{ phrase: <strong id="delete-account-phrase">{requiredPhrase}</strong> }}
            />
          </label>
          <input
            id="delete-account-confirmation"
            type="text"
            autoComplete="off"
            spellcheck={false}
            maxLength={200}
            placeholder={requiredPhrase}
            value={confirmation}
            onInput={(event) => onInput(event.currentTarget.value)}
          />
          <DangerButton id="delete-account-submit" type="submit" disabled={!canSubmit}>
            {t(deleting ? 'Deleting…' : 'Delete account permanently')}
          </DangerButton>
        </DeleteAccountForm>
      </DangerDisclosure>
    </DangerSection>
  );
}
