import type { Profile } from '../api/account.js';
import { SettingsMessengersSection } from '../settings/SettingsMessengersSection.js';
import type { ProfileSetter } from '../stores/index.js';
import { ConnectShell, type GuideControls } from './ConnectShell.js';

export interface MessengersConnectPageProps {
  profile: Profile | null;
  onProfileChange: ProfileSetter;
  onError: (error: unknown) => void;
  onClearError?: (() => void) | undefined;
  controls: GuideControls;
}

export function MessengersConnectPage({
  profile,
  onProfileChange,
  onError,
  onClearError,
  controls,
}: MessengersConnectPageProps) {
  return (
    <ConnectShell
      dataChannel="messengers"
      title="Messengers"
      reassurance="Keep at least one way to sign in."
      subtitle="Send activities in a quick message. Daymerit scores and logs them for you."
      {...controls}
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
