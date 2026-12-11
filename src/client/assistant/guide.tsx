import { render, type RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { SOURCE_URL } from '../../shared/config.js';
import { getLanguage, t } from '../i18n/register.js';
import { brandMark, icon, iconButton, inlineLink } from '../ui/controls.styles.js';
import {
  agents,
  assistantIds,
  reducedMotion,
  type AgentConfig,
  type AssistantId,
} from './agents.js';
import { AssistantTabs } from './AssistantTabs.js';
import { ConnectLanguagePicker } from './ConnectLanguagePicker.js';
import { Disclosure } from './Disclosure.js';
import * as styles from './guide.styles.js';
import { GuideSteps } from './GuideSteps.js';
import { WalkthroughPlayer } from './WalkthroughPlayer.js';

export interface AssistantGuideOptions {
  selected?: string | undefined;
  onSelect?: ((id: string) => void) | undefined;
  onSelectLanguage?: ((code: string) => void | Promise<void>) | undefined;
  languageSaving?: boolean | undefined;
  languageError?: string | null | undefined;
  onBack?: (() => void) | undefined;
  backLabel?: string | undefined;
}

function cancelAnimations(animationsRef: RefObject<Animation[]>) {
  animationsRef.current.forEach((animation) => animation.cancel());
  animationsRef.current = [];
}

function trackAnimation(
  animation: Animation,
  animationsRef: RefObject<Animation[]>,
  onIdle?: () => void,
) {
  animationsRef.current.push(animation);
  void animation.finished
    .catch(() => {})
    .finally(() => {
      animationsRef.current = animationsRef.current.filter((item) => item !== animation);
      if (!animationsRef.current.length) {
        onIdle?.();
      }
    });
}

function useTabSwitchTransition(
  id: AssistantId,
  cardRef: RefObject<HTMLElement | null>,
  stepsRef: RefObject<HTMLDivElement | null>,
) {
  const previousIdRef = useRef<AssistantId>(id);
  const lastHeightRef = useRef(0);
  const animationsRef = useRef<Animation[]>([]);

  useEffect(() => {
    const card = cardRef.current;
    if (!card || typeof ResizeObserver !== 'function') {
      return () => cancelAnimations(animationsRef);
    }
    const observer = new ResizeObserver(() => {
      if (!animationsRef.current.length) {
        lastHeightRef.current = card.getBoundingClientRect().height;
      }
    });
    observer.observe(card);
    return () => {
      observer.disconnect();
      cancelAnimations(animationsRef);
    };
  }, [cardRef]);

  useLayoutEffect(() => {
    const previousId = previousIdRef.current;
    previousIdRef.current = id;
    const card = cardRef.current;
    if (previousId === id) {
      lastHeightRef.current = card?.getBoundingClientRect().height ?? 0;
      return;
    }

    const fromIndex = assistantIds.indexOf(previousId);
    const fromHeight = lastHeightRef.current;
    cancelAnimations(animationsRef);

    const toHeight = card?.getBoundingClientRect().height ?? 0;
    lastHeightRef.current = toHeight;
    if (reducedMotion()) {
      return;
    }

    if (card && fromHeight > 0 && Math.abs(toHeight - fromHeight) > 1) {
      const animation = card.animate([{ height: `${fromHeight}px` }, { height: `${toHeight}px` }], {
        duration: 220,
        easing: 'cubic-bezier(.22,1,.36,1)',
      });
      trackAnimation(animation, animationsRef, () => {
        if (cardRef.current) {
          lastHeightRef.current = cardRef.current.getBoundingClientRect().height;
        }
      });
    }

    const steps = stepsRef.current;
    if (steps) {
      const direction = assistantIds.indexOf(id) > fromIndex ? 1 : -1;
      const slide = steps.animate(
        [
          { opacity: 0, transform: `translateX(${direction * 6}px)` },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 180, easing: 'ease-out' },
      );
      trackAnimation(slide, animationsRef);
    }
  }, [id, cardRef, stepsRef]);
}

function useCopyUrl(
  id: AssistantId,
  serverUrl: string,
  urlInputRef: RefObject<HTMLInputElement | null>,
) {
  const [copied, setCopied] = useState({ tab: id, top: false, step: false });
  const copyGenerationRef = useRef(0);

  useLayoutEffect(() => {
    copyGenerationRef.current += 1;
  }, [id]);

  useEffect(
    () => () => {
      copyGenerationRef.current += 1;
    },
    [],
  );

  const copyUrl = async (target: 'top' | 'step') => {
    const generation = copyGenerationRef.current;
    const copyTab = id;
    try {
      await navigator.clipboard.writeText(serverUrl);
      if (generation !== copyGenerationRef.current) {
        return;
      }
      setCopied((current) => ({
        tab: copyTab,
        top: target === 'top' || (current.tab === copyTab && current.top),
        step: target === 'step' || (current.tab === copyTab && current.step),
      }));
    } catch {
      if (generation === copyGenerationRef.current) {
        urlInputRef.current?.select();
      }
    }
  };

  return { copied, copyUrl };
}

function AssistantCard({ id, agent }: { id: AssistantId; agent: AgentConfig }) {
  const [openStep, setOpenStep] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  const stepsRef = useRef<HTMLDivElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);

  useTabSwitchTransition(id, cardRef, stepsRef);

  const serverUrl = `${location.origin}/mcp`;
  const isLocalPreview = ['localhost', '127.0.0.1'].includes(location.hostname);
  const { copied, copyUrl } = useCopyUrl(id, serverUrl, urlInputRef);

  return (
    <section
      ref={cardRef}
      id="assistant-steps"
      class={styles.assistantCard}
      role="tabpanel"
      aria-labelledby={`assistant-tab-${id}`}
    >
      {agent.video && (
        <WalkthroughPlayer
          assistantName={agent.name}
          media={agent.video}
          onSelectStep={setOpenStep}
        />
      )}
      <label class={styles.guideUrlLabel} htmlFor="guide-url">
        {t('Connection URL')}
      </label>
      <div class={styles.guideUrlRow}>
        <input ref={urlInputRef} id="guide-url" readOnly value={serverUrl} />
        <button
          type="button"
          class={styles.guideCopy}
          onClick={() => {
            void copyUrl('top');
          }}
        >
          {copied.tab === id && copied.top ? t('Copied') : t('Copy')}
        </button>
      </div>
      {isLocalPreview && (
        <p class={styles.guideLocalNote}>
          {t('Cloud assistants need the deployed HTTPS address. This is a local preview.')}
        </p>
      )}
      <p class={styles.guidePrerequisite}>
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M12 16v-4" />
          <path d="M12 8h.01" />
        </svg>
        <span>{t(agent.prerequisite)}</span>
      </p>
      <GuideSteps
        id={id}
        agent={agent}
        serverUrl={serverUrl}
        openIndex={openStep}
        stepCopied={copied.tab === id && copied.step}
        stepsRef={stepsRef}
        onSelectStep={setOpenStep}
        onCopyUrl={() => {
          void copyUrl('step');
        }}
      />
      <Disclosure
        className={styles.assistantMore}
        contentClassName=""
        open={moreOpen}
        onToggle={setMoreOpen}
        summary={t('More help')}
      >
        <p>{t('Your workspace may need an administrator to add this connection.')}</p>
        <a class={inlineLink} href={agent.help} target="_blank" rel="noopener noreferrer">
          {t('Official instructions')}
        </a>
      </Disclosure>
    </section>
  );
}

export function AssistantGuide({
  selected,
  onSelect,
  onSelectLanguage,
  languageSaving = false,
  languageError = null,
  onBack,
  backLabel = 'Back to Connections',
}: AssistantGuideOptions) {
  const language = getLanguage();
  const id: AssistantId =
    selected && Object.hasOwn(agents, selected) ? (selected as AssistantId) : 'chatgpt';

  return (
    <div class={styles.assistantShell} data-assistant={id} lang={language}>
      <header class={styles.assistantHeader}>
        <button
          type="button"
          class={styles.guideBack}
          onClick={() => (onBack ? onBack() : location.assign('/'))}
        >
          <span>← </span>
          {t(backLabel)}
        </button>
        <div class={styles.assistantHeaderRight}>
          <span class={styles.assistantBrand}>
            <img
              class={brandMark}
              src="/favicon.svg"
              alt=""
              width={23}
              height={23}
              aria-hidden="true"
            />
            Daymerit
          </span>
          <a
            id="connect-source-link"
            class={iconButton}
            href={SOURCE_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t('Source code')}
            title={t('Source code')}
          >
            <svg class={icon} viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 19c-4 1-4-2-6-2m12 4v-3.4a3 3 0 0 0-.8-2.3c2.7-.3 5.5-1.3 5.5-6A4.7 4.7 0 0 0 18.4 6a4.3 4.3 0 0 0-.1-3s-1-.3-3.4 1.3a11.8 11.8 0 0 0-6.2 0C6.3 2.7 5.3 3 5.3 3a4.3 4.3 0 0 0-.1 3A4.7 4.7 0 0 0 4 9.3c0 4.7 2.8 5.7 5.5 6A3 3 0 0 0 8.7 18V21" />
            </svg>
          </a>
          <ConnectLanguagePicker onSelectLanguage={onSelectLanguage} saving={languageSaving} />
        </div>
      </header>
      {languageError && (
        <p class={styles.guideError} role="alert">
          {t(languageError)}
        </p>
      )}
      <h1 class={styles.assistantTitle} tabIndex={-1}>
        {t('Connect your assistant')}
      </h1>
      <p class={styles.assistantSubtitle}>{t('Choose an assistant. We’ll take it from here.')}</p>
      <AssistantTabs selectedId={id} onSelect={onSelect} />
      <AssistantCard id={id} agent={agents[id]} />
      <p class={styles.assistantReassurance}>
        {t('Your calendar stays yours. Disconnect any time in Connections.')}
      </p>
      <a class={styles.assistantFooterLink} href="/landing">
        {t('About Daymerit')}
      </a>
    </div>
  );
}

export function renderAssistantGuide(container: HTMLElement, options: AssistantGuideOptions = {}) {
  render(<AssistantGuide {...options} />, container);
}
