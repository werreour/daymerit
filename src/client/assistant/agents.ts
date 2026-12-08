export interface AgentConfig {
  name: string;
  url: string;
  help: string;
  menu: string;
  create?: string;
  enable: string;
}

export type AssistantId = 'chatgpt' | 'grok' | 'claude';

export const agents: Record<AssistantId, AgentConfig> = {
  chatgpt: {
    name: 'ChatGPT',
    url: 'https://chatgpt.com',
    help: 'https://developers.openai.com/api/docs/guides/custom-mcp-server',
    menu: 'Plugins → + → Add custom MCP server',
    create: 'Create as plugin',
    enable: 'Then select @Daymerit in your chat.',
  },
  grok: {
    name: 'Grok',
    url: 'https://grok.com/connectors',
    help: 'https://docs.grok.com/grok/connectors',
    menu: 'Connectors → New Connector → Custom',
    enable: 'Then enable Daymerit in your conversation.',
  },
  claude: {
    name: 'Claude',
    url: 'https://claude.ai',
    help: 'https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp',
    menu: 'Customize → Connectors → + Add → Custom',
    create: 'Add',
    enable: 'Then enable Daymerit in your conversation.',
  },
};

export const assistantIds: string[] = Object.keys(agents);

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
