import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { APPLE_SHORTCUT_URL } from '../../browser/site.js';
import { siriPosters, siriSetupExample, siriWalkthrough } from '../../shared/connect-media.js';
import type { Profile } from '../api/account.js';
import type { SiriPlatform } from '../calendar/model.js';
import { t } from '../i18n/register.js';
import {
  SettingsShortcutSection,
  showAppleShortcutTemplate,
} from '../settings/SettingsShortcutSection.js';
import type { ProfileSetter } from '../stores/index.js';
import { GuideTabs } from './AssistantTabs.js';
import { ConnectShell, type GuideControls } from './ConnectShell.js';
import { Disclosure } from './Disclosure.js';
import {
  assistantOpen,
  GuidePrompt,
  guideStep,
  StepsContainer,
  stepNumber,
} from './GuideSteps.styles.js';
import {
  SetupExample,
  SiriCard,
  SiriControlsWrap,
  SiriHero,
  siriStepBody,
  siriTabEqual,
} from './SiriConnectPage.styles.js';
import { WalkthroughPlayer } from './WalkthroughPlayer.js';

interface SiriPlatformConfig {
  id: SiriPlatform;
  label: string;
  poster: string;
  renameBody: string;
  triggerBody: string;
  triggerExample: string;
}

const SIRI_PLATFORMS: Readonly<Record<SiriPlatform, SiriPlatformConfig>> = {
  ios: {
    id: 'ios',
    label: 'iPhone & iPad',
    poster: siriPosters.ios,
    renameBody:
      'In Shortcuts, tap the three dots on the shortcut, tap the down arrow beside its name, then choose Rename. Enter a phrase like “Log a win” and tap Done.',
    triggerBody:
      'Say “Hey Siri” followed by your shortcut name, or pin it to your Home Screen, Lock Screen, or Action Button.',
    triggerExample: '“Hey Siri, Log a win” → “Ran 5 km this morning”',
  },
  mac: {
    id: 'mac',
    label: 'Mac',
    poster: siriPosters.mac,
    renameBody:
      'In Shortcuts, Control-click the shortcut and choose Rename. Enter a phrase like “Log a win” and click Done.',
    triggerBody:
      'Trigger the shortcut with Siri, Type to Siri, Spotlight, or the Shortcuts menu bar item.',
    triggerExample: 'Spotlight → “Log a win” → “Deep work for 90 minutes”',
  },
};

const PLATFORM_LIST: readonly SiriPlatform[] = ['ios', 'mac'];

function ShortcutInstall({ platform }: { platform: SiriPlatform }) {
  return (
    <>
      <p>
        {t(
          'Create a token above and copy it now. If you regenerate it, update every shortcut that used the old token.',
        )}
      </p>
      <p>
        {t(
          'Open the link below. Choose Get Shortcut if shown, then Set Up Shortcut. Paste only the token when prompted and choose Add Shortcut.',
        )}
      </p>
      <a
        id="shortcut-install-link"
        href={APPLE_SHORTCUT_URL}
        target="_blank"
        rel="noopener noreferrer"
        class={assistantOpen}
      >
        {t('Add to Apple Shortcuts')}
      </a>
      {platform === 'ios' && (
        <SetupExample data-siri-setup-example>
          {/* One composite illustration. Stack its two screens on narrow devices. */}
          <img src={siriSetupExample} alt="" loading="lazy" />
          <img src={siriSetupExample} alt="" loading="lazy" />
        </SetupExample>
      )}
    </>
  );
}

interface SiriStepItem {
  title: string;
  body: ComponentChildren;
}

function SiriStepsAccordion({
  platform,
  hasTemplate,
  openStep,
  onSelectStep,
}: {
  platform: SiriPlatformConfig;
  hasTemplate: boolean;
  openStep: number;
  onSelectStep: (index: number) => void;
}) {
  const steps: readonly SiriStepItem[] = [
    {
      title: 'Add the shortcut',
      body: hasTemplate ? (
        <ShortcutInstall platform={platform.id} />
      ) : (
        <p>{t('Follow the manual setup steps above to create the shortcut with your token.')}</p>
      ),
    },
    {
      title: 'Rename to any Siri phrase',
      body: <p>{t(platform.renameBody)}</p>,
    },
    {
      title: 'Try it with Siri',
      body: (
        <>
          <p>{t(platform.triggerBody)}</p>
          {hasTemplate && (
            <p>
              {t(
                'When you see or hear “Tell Daymerit”, describe your activity. Keep your token private. Allow the connection to Daymerit if asked.',
              )}
            </p>
          )}
          <GuidePrompt>{t(platform.triggerExample)}</GuidePrompt>
        </>
      ),
    },
  ];

  return (
    <StepsContainer>
      {steps.map((step, index) => (
        <Disclosure
          key={`${platform.id}-${index}`}
          className={guideStep}
          contentClassName={siriStepBody}
          open={openStep === index}
          onToggle={(isOpen) => onSelectStep(isOpen ? index : -1)}
          summary={
            <>
              <span class={stepNumber}>{index + 1}</span>
              <span>{t(step.title)}</span>
            </>
          }
        >
          {step.body}
        </Disclosure>
      ))}
    </StepsContainer>
  );
}

export interface SiriConnectPageProps {
  platform: SiriPlatform;
  onSelectPlatform: (platform: SiriPlatform) => void;
  profile: Profile | null;
  onProfileChange: ProfileSetter;
  onError: (error: unknown) => void;
  onClearError?: (() => void) | undefined;
  controls: GuideControls;
}

export function SiriConnectPage({
  platform,
  onSelectPlatform,
  profile,
  onProfileChange,
  onError,
  onClearError,
  controls,
}: SiriConnectPageProps) {
  const [openStep, setOpenStep] = useState(0);
  const config = SIRI_PLATFORMS[platform];
  const hasTemplate = showAppleShortcutTemplate();

  return (
    <ConnectShell
      dataChannel="siri"
      title="Apple Shortcuts & Siri"
      subtitle="Log activities with Siri or a quick shortcut on iPhone, iPad, Apple Watch, or Mac."
      {...controls}
    >
      <GuideTabs
        ids={PLATFORM_LIST}
        selectedId={config.id}
        label={t('Apple Shortcuts & Siri')}
        prefix="siri"
        panel="siri-steps-panel"
        tabClass={siriTabEqual}
        labelFor={(id) => t(SIRI_PLATFORMS[id].label)}
        onSelect={onSelectPlatform}
      />
      <SiriCard id="siri-steps-panel" role="tabpanel" aria-labelledby={`siri-tab-${config.id}`}>
        {hasTemplate && platform === 'ios' ? (
          <WalkthroughPlayer
            assistantName={t('Apple Shortcuts & Siri')}
            media={siriWalkthrough}
            onSelectStep={setOpenStep}
          />
        ) : (
          <SiriHero>
            <img src={config.poster} alt="" width={1280} height={720} />
          </SiriHero>
        )}
        <SiriControlsWrap>
          <SettingsShortcutSection
            profile={profile}
            onProfileChange={onProfileChange}
            onError={onError}
            onClearError={onClearError}
          />
        </SiriControlsWrap>
        <SiriStepsAccordion
          platform={config}
          hasTemplate={hasTemplate}
          openStep={openStep}
          onSelectStep={setOpenStep}
        />
      </SiriCard>
    </ConnectShell>
  );
}
