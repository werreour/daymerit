import { cx } from '@linaria/core';
import type { ComponentChildren, RefObject } from 'preact';
import { LocalizedText, t } from '../i18n/register.js';
import type { AgentConfig, AssistantId } from './agents.js';
import { Disclosure } from './Disclosure.js';
import { guideCopy } from './guide.styles.js';
import * as styles from './GuideSteps.styles.js';

export interface GuideStepsProps {
  id: AssistantId;
  agent: AgentConfig;
  serverUrl: string;
  openIndex: number;
  stepCopied: boolean;
  stepsRef: RefObject<HTMLDivElement | null>;
  onSelectStep: (index: number) => void;
  onCopyUrl: () => void;
}

type StepContentProps = Pick<
  GuideStepsProps,
  'id' | 'agent' | 'serverUrl' | 'stepCopied' | 'onCopyUrl'
>;

function ConnectionFields({ id, agent, serverUrl, stepCopied, onCopyUrl }: StepContentProps) {
  return (
    <>
      <dl class={styles.guideFields}>
        <dt>Name</dt>
        <dd>Daymerit</dd>
        <dt>Server URL</dt>
        <dd class={styles.guideFieldValue}>
          <span>{serverUrl}</span>
          <button
            type="button"
            class={cx(guideCopy, styles.guideFieldCopy)}
            aria-label={t('Copy: {label}', { label: t('Connection URL') })}
            onClick={onCopyUrl}
          >
            {stepCopied ? t('Copied') : t('Copy')}
          </button>
        </dd>
        {id !== 'grok' && (
          <>
            <dt>Authentication</dt>
            <dd>OAuth</dd>
          </>
        )}
      </dl>
      {id !== 'grok' && <p>{t('If asked, choose Automatic registration (DCR).')}</p>}
      <p>{t('No API key, client ID or client secret is needed.')}</p>
      {agent.create && (
        <p>
          <LocalizedText
            message="Then click {action}."
            slots={{ action: <strong>{agent.create}</strong> }}
          />
        </p>
      )}
    </>
  );
}

function stepEntries(content: StepContentProps): [string, ComponentChildren][] {
  const { agent } = content;
  return [
    [
      'Add Daymerit',
      <>
        <p>{t('On the web, open this menu:')}</p>
        <p class={styles.guideMenu}>{agent.menu}</p>
        <a
          class={cx(styles.assistantOpen, 'assistant-open')}
          href={agent.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('Open {assistant}', { assistant: agent.name })}
        </a>
      </>,
    ],
    ['Paste the connection URL', <ConnectionFields {...content} />],
    [
      'Sign in and approve',
      <>
        <p>
          {t(
            'The assistant opens Daymerit. Sign in to the account you want to connect, review the requested access and approve.',
          )}
        </p>
        <p>
          {t(
            'Return to the assistant after approval. If you see a Connect button, click it to finish.',
          )}
        </p>
      </>,
    ],
    [
      'Test the connection',
      <>
        <p>{t(agent.enable)}</p>
        <p>{t('Start a new chat and try:')}</p>
        <blockquote class={styles.guidePrompt}>
          {t('Use Daymerit to show my events for today.')}
        </blockquote>
        <p>
          {t(
            'The assistant should show your events, or say there are none. Manage or disconnect it in Settings → AI connections.',
          )}
        </p>
      </>,
    ],
  ];
}

export function GuideSteps({ openIndex, stepsRef, onSelectStep, ...content }: GuideStepsProps) {
  return (
    <div ref={stepsRef} class={styles.guideSteps}>
      {stepEntries(content).map(([title, body], index) => (
        <Disclosure
          key={index}
          className={cx(styles.guideStep, 'guide-step')}
          contentClassName={styles.guideStepContent}
          open={openIndex === index}
          onToggle={(open) => onSelectStep(open ? index : -1)}
          summary={
            <>
              <span class={styles.stepNumber} aria-hidden="true">
                {index + 1}
              </span>
              <span>{t(title)}</span>
            </>
          }
        >
          {body}
        </Disclosure>
      ))}
    </div>
  );
}
