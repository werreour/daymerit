import { cx } from '@linaria/core';
import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { APPLE_SHORTCUT_URL } from '../site.js';
import { siriPosters, siriSetupExample, siriWalkthrough } from '../../shared/connect-media.js';
import type { Profile } from '../api/account.js';
import type { SiriPlatform } from '../calendar/model.js';
import { getLanguage, t } from '../i18n/register.js';
import {
  SettingsShortcutSection,
  showAppleShortcutTemplate,
} from '../settings/SettingsShortcutSection.js';
import type { ProfileSetter } from '../stores/index.js';
import { useTabIndicator } from './AssistantTabs.js';
import * as tabStyles from './AssistantTabs.styles.js';
import { ConnectShell } from './ConnectShell.js';
import { Disclosure } from './Disclosure.js';
import * as stepStyles from './GuideSteps.styles.js';
import * as styles from './SiriConnectPage.styles.js';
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

function nextPlatformId(current: SiriPlatform, keyName: string): SiriPlatform | null {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(keyName)) {
    return null;
  }
  if (keyName === 'Home') {
    return PLATFORM_LIST[0] ?? 'ios';
  }
  if (keyName === 'End') {
    return PLATFORM_LIST[PLATFORM_LIST.length - 1] ?? 'mac';
  }
  const index = PLATFORM_LIST.indexOf(current);
  const delta = keyName === 'ArrowRight' ? 1 : PLATFORM_LIST.length - 1;
  return PLATFORM_LIST[(index + delta) % PLATFORM_LIST.length] ?? 'ios';
}

function SiriPlatformTabs({
  selected,
  onSelect,
}: {
  selected: SiriPlatform;
  onSelect: (platform: SiriPlatform) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Partial<Record<SiriPlatform, HTMLButtonElement | null>>>({});
  const language = getLanguage();
  const indicator = useTabIndicator(listRef, tabRefs, PLATFORM_LIST, selected, language);
  const indicatorStyle = indicator
    ? { '--indicator-x': `${indicator.x}px`, '--indicator-width': `${indicator.width}px` }
    : undefined;

  return (
    <div
      ref={listRef}
      class={tabStyles.assistantTabs}
      role="tablist"
      aria-label={t('Apple Shortcuts & Siri')}
      style={indicatorStyle}
    >
      <span class={tabStyles.assistantTabIndicator} aria-hidden="true" />
      {PLATFORM_LIST.map((id) => {
        const platform = SIRI_PLATFORMS[id];
        const active = platform.id === selected;
        return (
          <button
            key={platform.id}
            ref={(node) => {
              tabRefs.current[platform.id] = node;
            }}
            id={`siri-tab-${platform.id}`}
            class={cx(tabStyles.assistantTab, styles.siriTabEqual)}
            type="button"
            role="tab"
            aria-selected={active ? 'true' : 'false'}
            aria-controls="siri-steps-panel"
            tabIndex={active ? 0 : -1}
            onClick={() => onSelect(platform.id)}
            onKeyDown={(event) => {
              const target = nextPlatformId(platform.id, event.key);
              if (!target) {
                return;
              }
              event.preventDefault();
              onSelect(target);
              tabRefs.current[target]?.focus();
            }}
          >
            {t(platform.label)}
          </button>
        );
      })}
    </div>
  );
}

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
        class={stepStyles.assistantOpen}
      >
        {t('Add to Apple Shortcuts')}
      </a>
      {platform === 'ios' && (
        <div class={styles.setupExample} data-siri-setup-example>
          {/* One composite illustration. Stack its two screens on narrow devices. */}
          <img src={siriSetupExample} alt="" loading="lazy" />
          <img src={siriSetupExample} alt="" loading="lazy" />
        </div>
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
          <blockquote class={stepStyles.guidePrompt}>{t(platform.triggerExample)}</blockquote>
        </>
      ),
    },
  ];

  return (
    <div class={stepStyles.guideSteps}>
      {steps.map((step, index) => (
        <Disclosure
          key={`${platform.id}-${index}`}
          className={stepStyles.guideStep}
          contentClassName={styles.siriStepBody}
          open={openStep === index}
          onToggle={(isOpen) => onSelectStep(isOpen ? index : -1)}
          summary={
            <>
              <span class={stepStyles.stepNumber}>{index + 1}</span>
              <span>{t(step.title)}</span>
            </>
          }
        >
          {step.body}
        </Disclosure>
      ))}
    </div>
  );
}

export interface SiriConnectPageProps {
  platform: SiriPlatform;
  onSelectPlatform: (platform: SiriPlatform) => void;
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

export function SiriConnectPage({
  platform,
  onSelectPlatform,
  profile,
  onProfileChange,
  onError,
  onClearError,
  onSelectLanguage,
  languageSaving = false,
  errorText = null,
  backLabel = 'Back to Connections',
  onBack,
}: SiriConnectPageProps) {
  const [openStep, setOpenStep] = useState(0);
  const config = SIRI_PLATFORMS[platform];
  const hasTemplate = showAppleShortcutTemplate();

  return (
    <ConnectShell
      dataChannel="siri"
      title="Apple Shortcuts & Siri"
      subtitle="Log activities with Siri or a quick shortcut on iPhone, iPad, Apple Watch, or Mac."
      backLabel={backLabel}
      onBack={onBack}
      onSelectLanguage={onSelectLanguage}
      languageSaving={languageSaving}
      errorText={errorText}
    >
      <SiriPlatformTabs selected={config.id} onSelect={onSelectPlatform} />
      <section
        id="siri-steps-panel"
        class={styles.siriCard}
        role="tabpanel"
        aria-labelledby={`siri-tab-${config.id}`}
      >
        {hasTemplate && platform === 'ios' ? (
          <WalkthroughPlayer
            assistantName={t('Apple Shortcuts & Siri')}
            media={siriWalkthrough}
            onSelectStep={setOpenStep}
          />
        ) : (
          <div class={styles.siriHero}>
            <img src={config.poster} alt="" width={1280} height={720} />
          </div>
        )}
        <div class={styles.siriControlsWrap}>
          <SettingsShortcutSection
            profile={profile}
            onProfileChange={onProfileChange}
            onError={onError}
            onClearError={onClearError}
          />
        </div>
        <SiriStepsAccordion
          platform={config}
          hasTemplate={hasTemplate}
          openStep={openStep}
          onSelectStep={setOpenStep}
        />
      </section>
    </ConnectShell>
  );
}
