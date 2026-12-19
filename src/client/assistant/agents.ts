import { APP_ASSISTANTS } from '../../shared/app-routes.js';
import { connectMedia, type ConnectVideoMedia } from '../../shared/connect-media.js';

type AssistantKind = 'web' | 'agents' | 'other';

export interface AgentConfig {
  readonly name: string;
  readonly kind: AssistantKind;
  readonly translateName?: boolean;
  readonly prerequisite: string;
  readonly url?: string;
  readonly help: string;
  readonly menu?: string;
  readonly create?: string;
  readonly enable: string;
  readonly video?: ConnectVideoMedia;
}

export type { AssistantId } from '../../shared/app-routes.js';
import type { AssistantId } from '../../shared/app-routes.js';

export const agents: Record<AssistantId, AgentConfig> = {
  chatgpt: {
    name: 'ChatGPT',
    kind: 'web',
    prerequisite:
      'Requires a paid ChatGPT plan (Plus, Pro, Business, or Enterprise) with Developer mode enabled.',
    url: 'https://chatgpt.com',
    help: 'https://developers.openai.com/api/docs/guides/custom-mcp-server',
    menu: 'Plugins → + → Add custom MCP server',
    create: 'Create as plugin',
    enable: 'Then select @Daymerit in your chat.',
    video: connectMedia.chatgpt,
  },
  grok: {
    name: 'Grok',
    kind: 'web',
    prerequisite: 'Requires a paid Grok plan with custom MCP connectors.',
    url: 'https://grok.com/connectors',
    help: 'https://docs.grok.com/grok/connectors',
    menu: 'Connect Apps → Custom → Add MCP Server',
    create: 'Add MCP',
    enable: 'Then enable Daymerit in your conversation.',
    video: connectMedia.grok,
  },
  claude: {
    name: 'Claude',
    kind: 'web',
    prerequisite:
      'Works on Claude Free (up to 1 custom connector) and paid plans (Pro, Max, Team, or Enterprise).',
    url: 'https://claude.ai',
    help: 'https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp',
    menu: 'Plugins → + → Add custom connector',
    create: 'Add',
    enable: 'Then enable Daymerit in your conversation.',
    video: connectMedia.claude,
  },
  agents: {
    name: 'Agents',
    kind: 'agents',
    translateName: true,
    prerequisite: 'Requires a coding agent that supports remote HTTP MCP servers with OAuth.',
    help: 'https://modelcontextprotocol.io/docs/learn/client-concepts',
    enable: 'Open a new session in your coding agent and try:',
  },
  other: {
    name: 'Other',
    kind: 'other',
    translateName: true,
    prerequisite:
      'Requires an app that supports remote Streamable HTTP MCP servers with OAuth (DCR).',
    help: 'https://modelcontextprotocol.io/docs/learn/client-concepts',
    enable: 'Enable Daymerit in your app if needed.',
  },
};

export const assistantIds = APP_ASSISTANTS;

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
