import { type ComponentChildren, type RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n/register.js';
import { InlineLink } from '../ui/controls.styles.js';
import {
  agents,
  assistantIds,
  reducedMotion,
  type AgentConfig,
  type AssistantId,
} from './agents.js';
import { AssistantTabs } from './AssistantTabs.js';
import { ConnectShell, type GuideControls } from './ConnectShell.js';
import { Disclosure } from './Disclosure.js';
import {
  GuideCard,
  assistantMore,
  GuideCopy,
  GuideLocalNote,
  GuidePrerequisite,
  GuideUrlLabel,
  GuideUrlRow,
} from './guide.styles.js';
import { GuideSteps } from './GuideSteps.js';
import { WalkthroughPlayer } from './WalkthroughPlayer.js';

export interface AssistantGuideOptions {
  selected?: string | undefined;
  onSelect: (id: AssistantId) => void;
  controls: GuideControls;
  connectedApps?: ComponentChildren | undefined;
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
    const liveHeight = animationsRef.current.length
      ? (card?.getBoundingClientRect().height ?? 0)
      : 0;
    const fromHeight = liveHeight > 0 ? liveHeight : lastHeightRef.current;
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

function Prerequisite({ agent }: { agent: AgentConfig }) {
  return (
    <GuidePrerequisite>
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
    </GuidePrerequisite>
  );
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

  return (
    <GuideCard
      ref={cardRef}
      id="assistant-steps"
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
      <GuideUrlLabel htmlFor="guide-url">{t('Connection URL')}</GuideUrlLabel>
      <GuideUrlRow>
        <input ref={urlInputRef} id="guide-url" readOnly value={serverUrl} />
        <GuideCopy text={serverUrl} scope={id} fallbackRef={urlInputRef} />
      </GuideUrlRow>
      {isLocalPreview && (
        <GuideLocalNote>
          {t('Cloud assistants need the deployed HTTPS address. This is a local preview.')}
        </GuideLocalNote>
      )}
      <Prerequisite agent={agent} />
      <GuideSteps
        id={id}
        agent={agent}
        serverUrl={serverUrl}
        openIndex={openStep}
        urlInputRef={urlInputRef}
        stepsRef={stepsRef}
        onSelectStep={setOpenStep}
      />
      <Disclosure
        className={assistantMore}
        contentClassName=""
        open={moreOpen}
        onToggle={setMoreOpen}
        summary={t('More help')}
      >
        <p>{t('Your workspace may need an administrator to add this connection.')}</p>
        <InlineLink href={agent.help} target="_blank" rel="noopener noreferrer">
          {t('Official instructions')}
        </InlineLink>
      </Disclosure>
    </GuideCard>
  );
}

export function AssistantGuide({
  selected,
  onSelect,
  controls,
  connectedApps,
}: AssistantGuideOptions) {
  const id: AssistantId = assistantIds.find((key) => key === selected) ?? 'chatgpt';

  return (
    <ConnectShell
      dataChannel="mcp"
      dataAssistant={id}
      title="Connect your assistant"
      subtitle="Choose an assistant. We’ll take it from here."
      {...controls}
    >
      <AssistantTabs selectedId={id} onSelect={onSelect} />
      <AssistantCard id={id} agent={agents[id]} />
      {connectedApps}
    </ConnectShell>
  );
}
