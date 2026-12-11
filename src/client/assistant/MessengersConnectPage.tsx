import type { Profile } from '../api/account.js';
import { SettingsMessengersSection } from '../settings/SettingsMessengersSection.js';
import type { ProfileSetter } from '../stores/index.js';
import { ConnectShell } from './ConnectShell.js';

export interface MessengersConnectPageProps {
  profile: Profile | null;
  onProfileChange: ProfileSetter;
  onError: (error: unknown) => void;
  onClearError?: (() => void) | undefined;
  onSelectLanguage?: ((code: string) => void | Promise<void>) | undefined;
  languageSaving?: boolean | undefined;
  errorText?: string | null | undefined;
  backLabel?: string | undefined;
  onBack: () => void;
}

export function MessengersConnectPage({
  profile,
  onProfileChange,
  onError,
  onClearError,
  onSelectLanguage,
  languageSaving = false,
  errorText = null,
  backLabel = 'Back to Connections',
  onBack,
}: MessengersConnectPageProps) {
  return (
    <ConnectShell
      dataChannel="messengers"
      title="Messengers"
      subtitle="Send activities in a quick message. Daymerit scores and logs them for you."
      backLabel={backLabel}
      onBack={onBack}
      onSelectLanguage={onSelectLanguage}
      languageSaving={languageSaving}
      errorText={errorText}
    >
      <SettingsMessengersSection
        profile={profile}
        onProfileChange={onProfileChange}
        onError={onError}
        onClearError={onClearError}
      />
    </ConnectShell>
  );
}
