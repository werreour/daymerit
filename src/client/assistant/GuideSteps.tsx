import { cx } from '@linaria/core';
import type { ComponentChildren, RefObject } from 'preact';
import { useRef } from 'preact/hooks';
import { LocalizedText, t } from '../i18n/register.js';
import type { AgentConfig, AssistantId } from './agents.js';
import { Disclosure } from './Disclosure.js';
import {
  assistantOpen,
  GuideCodeBlock,
  GuideCodeCopy,
  GuideCodeHeader,
  GuideFieldCopy,
  GuideFields,
  GuideFieldValue,
  GuideMenu,
  GuidePrompt,
  guideStep,
  guideStepContent,
  StepsContainer,
  stepNumber,
} from './GuideSteps.styles.js';

export interface GuideStepsProps {
  id: AssistantId;
  agent: AgentConfig;
  serverUrl: string;
  openIndex: number;
  urlInputRef: RefObject<HTMLInputElement | null>;
  stepsRef: RefObject<HTMLDivElement | null>;
  onSelectStep: (index: number) => void;
}

type StepContentProps = Pick<GuideStepsProps, 'id' | 'agent' | 'serverUrl' | 'urlInputRef'>;

function CopyableCode({ label, code }: { label: string; code: string }) {
  const codeRef = useRef<HTMLElement>(null);

  return (
    <GuideCodeBlock>
      <GuideCodeHeader>
        <span>{label}</span>
        <GuideCodeCopy text={code} fallbackRef={codeRef} label={label} />
      </GuideCodeHeader>
      <pre>
        <code ref={codeRef}>{code}</code>
      </pre>
    </GuideCodeBlock>
  );
}

function ConnectionFields({ id, agent, serverUrl, urlInputRef }: StepContentProps) {
  const showAuth = id !== 'grok';
  const showTransport = id === 'other';
  return (
    <>
      <GuideFields>
        <dt>Name</dt>
        <dd>Daymerit</dd>
        <dt>Server URL</dt>
        <GuideFieldValue>
          <span>{serverUrl}</span>
          <GuideFieldCopy
            text={serverUrl}
            fallbackRef={urlInputRef}
            scope={id}
            label={t('Connection URL')}
          />
        </GuideFieldValue>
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
      </GuideFields>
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
      <GuidePrompt>{t('Use Daymerit to show my events for today.')}</GuidePrompt>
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
        {agent.menu && <GuideMenu>{agent.menu}</GuideMenu>}
        {agent.url && (
          <a
            class={cx(assistantOpen, 'assistant-open')}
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
    <StepsContainer ref={stepsRef}>
      {stepEntries(content).map(([title, body], index) => (
        <Disclosure
          key={`${content.id}-${index}`}
          className={cx(guideStep, 'guide-step')}
          contentClassName={guideStepContent}
          open={openIndex === index}
          onToggle={(open) => onSelectStep(open ? index : -1)}
          summary={
            <>
              <span class={stepNumber} aria-hidden="true">
                {index + 1}
              </span>
              <span>{t(title)}</span>
            </>
          }
        >
          {body}
        </Disclosure>
      ))}
    </StepsContainer>
  );
}
