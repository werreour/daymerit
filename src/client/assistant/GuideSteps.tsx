import { cx } from '@linaria/core';
import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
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

function CopyableCode({ label, code }: { label: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const codeRef = useRef<HTMLElement>(null);
  const generationRef = useRef(0);

  useLayoutEffect(() => {
    generationRef.current += 1;
    setCopied(false);
  }, [code]);

  useEffect(
    () => () => {
      generationRef.current += 1;
    },
    [],
  );

  const copyCode = async () => {
    const generation = generationRef.current;
    try {
      await navigator.clipboard.writeText(code);
      if (generation === generationRef.current) {
        setCopied(true);
      }
    } catch {
      if (generation === generationRef.current && codeRef.current) {
        const selection = window.getSelection();
        if (selection) {
          const range = document.createRange();
          range.selectNodeContents(codeRef.current);
          selection.removeAllRanges();
          selection.addRange(range);
        }
      }
    }
  };

  return (
    <div class={styles.guideCodeBlock}>
      <div class={styles.guideCodeHeader}>
        <span>{label}</span>
        <button
          type="button"
          class={cx(guideCopy, styles.guideCodeCopy)}
          aria-label={t('Copy: {label}', { label })}
          onClick={() => {
            void copyCode();
          }}
        >
          {copied ? t('Copied') : t('Copy')}
        </button>
      </div>
      <pre>
        <code ref={codeRef}>{code}</code>
      </pre>
    </div>
  );
}

function ConnectionFields({ id, agent, serverUrl, stepCopied, onCopyUrl }: StepContentProps) {
  const showAuth = id !== 'grok';
  const showTransport = id === 'other';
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
        {showTransport && (
          <>
            <dt>{t('Transport')}</dt>
            <dd>{t('Streamable HTTP (Remote MCP)')}</dd>
          </>
        )}
        {showAuth && (
          <>
            <dt>Authentication</dt>
            <dd>OAuth</dd>
          </>
        )}
      </dl>
      {showAuth && <p>{t('If asked, choose Automatic registration (DCR).')}</p>}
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

function TestStepBody({ enable, combinedLead }: { enable: string; combinedLead?: boolean }) {
  return (
    <>
      <p>{t(enable)}</p>
      {!combinedLead && <p>{t('Start a new chat and try:')}</p>}
      <blockquote class={styles.guidePrompt}>
        {t('Use Daymerit to show my events for today.')}
      </blockquote>
      <p>
        {t(
          'The assistant should show your events, or say there are none. Manage or disconnect it in Connections → AI connections.',
        )}
      </p>
    </>
  );
}

function ApproveStepBody() {
  return (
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
    </>
  );
}

function agentStepEntries({ agent, serverUrl }: StepContentProps): [string, ComponentChildren][] {
  const claudeCodeConfig = JSON.stringify(
    {
      mcpServers: {
        daymerit: {
          type: 'http',
          url: serverUrl,
        },
      },
    },
    null,
    2,
  );
  const antigravityConfig = JSON.stringify(
    {
      mcpServers: {
        daymerit: {
          serverUrl,
        },
      },
    },
    null,
    2,
  );
  const codexConfig = `[mcp_servers.daymerit]\nurl = ${JSON.stringify(serverUrl)}`;
  const claudeCli = `claude mcp add --transport http daymerit ${serverUrl}`;
  const codexCli = `codex mcp add daymerit --url ${serverUrl}`;
  return [
    [
      'Add the remote MCP server',
      <>
        <p>
          {t(
            'Works with Codex, Antigravity (AGY), Claude Code, and any coding agent that supports remote HTTP MCP servers.',
          )}
        </p>
        <p>{t('Add Daymerit in your agent’s MCP config file:')}</p>
        <CopyableCode label="Claude Code (.mcp.json)" code={claudeCodeConfig} />
        <CopyableCode label="Antigravity (mcp_config.json)" code={antigravityConfig} />
        <CopyableCode label="Codex (config.toml)" code={codexConfig} />
        <p>
          {t(
            'Exact config format and field names (such as url, serverUrl, or type) may vary by agent.',
          )}
        </p>
      </>,
    ],
    [
      'Or register from the terminal',
      <>
        <p>
          {t(
            'If your agent supports adding remote MCP servers from the CLI, register Daymerit with the Streamable HTTP URL:',
          )}
        </p>
        <CopyableCode label="Claude Code" code={claudeCli} />
        <CopyableCode label="Codex" code={codexCli} />
        <p>{t('No API key, client ID or client secret is needed.')}</p>
      </>,
    ],
    [
      'Sign in and approve',
      <>
        <p>
          {t(
            'When the agent connects or calls Daymerit for the first time, it opens Daymerit in your browser. Sign in, review the requested access and approve.',
          )}
        </p>
        <p>
          {t('In Claude Code, run /mcp to authenticate. In Codex, run codex mcp login daymerit.')}
        </p>
        <p>
          {t('OAuth uses automatic registration (DCR), so no manual credentials are required.')}
        </p>
      </>,
    ],
    ['Test the connection', <TestStepBody enable={agent.enable} combinedLead />],
  ];
}

function otherStepEntries(content: StepContentProps): [string, ComponentChildren][] {
  return [
    [
      'Open MCP settings in your app',
      <>
        <p>
          {t(
            'Open your app’s MCP, Connectors, Integrations, or Tools settings and choose to add a custom remote HTTP MCP server.',
          )}
        </p>
      </>,
    ],
    ['Paste the connection URL', <ConnectionFields {...content} />],
    ['Sign in and approve', <ApproveStepBody />],
    ['Test the connection', <TestStepBody enable={content.agent.enable} />],
  ];
}

function webStepEntries(content: StepContentProps): [string, ComponentChildren][] {
  const { agent } = content;
  return [
    [
      'Add Daymerit',
      <>
        <p>{t('On the web, open this menu:')}</p>
        {agent.menu && <p class={styles.guideMenu}>{agent.menu}</p>}
        {agent.url && (
          <a
            class={cx(styles.assistantOpen, 'assistant-open')}
            href={agent.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('Open {assistant}', { assistant: agent.name })}
          </a>
        )}
      </>,
    ],
    ['Paste the connection URL', <ConnectionFields {...content} />],
    ['Sign in and approve', <ApproveStepBody />],
    ['Test the connection', <TestStepBody enable={agent.enable} />],
  ];
}

function stepEntries(content: StepContentProps): [string, ComponentChildren][] {
  if (content.agent.kind === 'agents') {
    return agentStepEntries(content);
  }
  if (content.agent.kind === 'other') {
    return otherStepEntries(content);
  }
  return webStepEntries(content);
}

export function GuideSteps({ openIndex, stepsRef, onSelectStep, ...content }: GuideStepsProps) {
  return (
    <div ref={stepsRef} class={styles.guideSteps}>
      {stepEntries(content).map(([title, body], index) => (
        <Disclosure
          key={`${content.id}-${index}`}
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
