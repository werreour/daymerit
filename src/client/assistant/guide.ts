import { getLanguage, t } from '../i18n/register.js';
const agents: Record<
  string,
  { name: string; url: string; help: string; menu: string; create?: string; enable: string }
> = {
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
const make = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = '',
  text = '',
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  node.className = cls || '';
  if (text) node.textContent = text;
  return node;
};
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
interface Disclosure {
  open: boolean;
  animation: Animation | null;
  setOpen: (open: boolean) => void;
}
const disclosures = new WeakMap<Element, Disclosure>();
function animateDisclosure(details: HTMLDetailsElement, content: HTMLElement, onOpen?: () => void) {
  const summary = details.querySelector('summary');
  if (!summary) return;
  const state: Disclosure = { open: details.open, animation: null, setOpen: () => {} };
  disclosures.set(details, state);
  const setOpen = (open: boolean) => {
    const from = details.getBoundingClientRect().height;
    state.animation?.cancel();
    state.open = open;
    summary.setAttribute('aria-expanded', String(open));
    if (open) onOpen?.();
    if (reducedMotion()) {
      details.open = open;
      details.style.removeProperty('height');
      return;
    }
    // Keep the content rendered until the closing animation has finished.
    details.open = true;
    const border = details.getBoundingClientRect().height - details.clientHeight;
    const to =
      summary.getBoundingClientRect().height +
      (open ? content.getBoundingClientRect().height : 0) +
      border;
    const animation = details.animate([{ height: from + 'px' }, { height: to + 'px' }], {
      duration: 220,
      easing: 'cubic-bezier(.22,1,.36,1)',
    });
    state.animation = animation;
    animation.finished
      .then(() => {
        if (state.animation !== animation) return;
        details.open = open;
        state.animation = null;
      })
      .catch(() => {});
  };
  state.setOpen = setOpen;
  summary.addEventListener('click', (event) => {
    event.preventDefault();
    setOpen(!state.open);
  });
}
export const assistantIds = Object.keys(agents);
export function renderAssistantGuide(
  container: HTMLElement,
  {
    selected = 'chatgpt',
    onSelect,
    onBack,
    backLabel = 'Back to Settings',
  }: {
    selected?: string | undefined;
    onSelect?: (id: string) => void;
    onBack?: () => void;
    backLabel?: string;
  } = {},
) {
  const id = Object.hasOwn(agents, selected) ? selected : 'chatgpt',
    agent = agents[id];
  if (!agent) return;
  const previous = container.querySelector<HTMLElement>('.assistant-shell');
  const previousId = previous?.dataset.assistant;
  const switching = previousId && previousId !== id;
  const previousIndex = assistantIds.indexOf(previousId || '');
  const previousHeight = previous?.querySelector('.assistant-card')?.getBoundingClientRect().height;
  const previousSteps = previous?.querySelectorAll<HTMLDetailsElement>('.guide-step');
  const openIndex = previousSteps
    ? Array.from(previousSteps).findIndex((step) => disclosures.get(step)?.open ?? step.open)
    : 0;
  const shell = make('div', 'assistant-shell');
  shell.dataset.assistant = id;
  shell.lang = getLanguage();
  const header = make('header', 'assistant-header');
  const back = make('button', 'guide-back', t(backLabel));
  back.type = 'button';
  back.prepend(make('span', '', '← '));
  back.addEventListener('click', onBack || (() => location.assign('/')));
  const brand = make('span', 'assistant-brand', 'Daymerit');
  const mark = make('img', 'brand-mark');
  mark.src = '/favicon.svg';
  mark.alt = '';
  mark.width = 23;
  mark.height = 23;
  mark.setAttribute('aria-hidden', 'true');
  brand.prepend(mark);
  header.append(back, brand);
  const heading = make('h1', 'assistant-title', t('Connect your assistant'));
  heading.tabIndex = -1;
  shell.append(
    header,
    heading,
    make('p', 'assistant-subtitle', t('Choose an assistant. We’ll take it from here.')),
  );
  const tabs = make('div', 'assistant-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', t('Choose your assistant'));
  const indicator = make('span', 'assistant-tab-indicator');
  indicator.setAttribute('aria-hidden', 'true');
  tabs.append(indicator);
  tabs.style.setProperty('--tab-index', String(assistantIds.indexOf(id)));
  for (const [key, value] of Object.entries(agents)) {
    const button = make('button', 'assistant-tab', value.name);
    button.type = 'button';
    button.id = 'assistant-tab-' + key;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', String(key === id));
    button.setAttribute('aria-controls', 'assistant-steps');
    button.tabIndex = key === id ? 0 : -1;
    button.addEventListener('click', () => {
      if (key === id) return;
      onSelect?.(key);
      requestAnimationFrame(() =>
        document.getElementById('assistant-tab-' + key)?.focus({ preventScroll: true }),
      );
    });
    button.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const index = assistantIds.indexOf(key),
        next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? 2
              : (index + (event.key === 'ArrowRight' ? 1 : 2)) % 3;
      onSelect?.(assistantIds[next] || 'chatgpt');
      requestAnimationFrame(() =>
        document.getElementById('assistant-tab-' + assistantIds[next])?.focus(),
      );
    });
    tabs.append(button);
  }
  shell.append(tabs);
  const card = make('section', 'assistant-card');
  card.id = 'assistant-steps';
  card.setAttribute('role', 'tabpanel');
  card.setAttribute('aria-labelledby', 'assistant-tab-' + id);
  const urlLabel = make('label', 'guide-url-label', t('Connection URL'));
  urlLabel.htmlFor = 'guide-url';
  const row = make('div', 'guide-url-row'),
    input = make('input', '');
  input.id = 'guide-url';
  input.readOnly = true;
  input.value = location.origin + '/mcp';
  const copy = make('button', 'guide-copy', t('Copy'));
  copy.type = 'button';
  const copyUrl = async (button: HTMLButtonElement) => {
    try {
      await navigator.clipboard.writeText(input.value);
      button.textContent = t('Copied');
    } catch {
      input.select();
    }
  };
  copy.addEventListener('click', () => void copyUrl(copy));
  row.append(input, copy);
  card.append(urlLabel, row);
  if (['localhost', '127.0.0.1'].includes(location.hostname))
    card.append(
      make(
        'p',
        'guide-local-note',
        t('Cloud assistants need the deployed HTTPS address. This is a local preview.'),
      ),
    );
  const steps = make('div', 'guide-steps');
  const addStep = (title: string, build: (content: HTMLElement) => void) => {
    const step = make('details', 'guide-step'),
      summary = make('summary', ''),
      number = make('span', 'step-number', String(steps.children.length + 1));
    number.setAttribute('aria-hidden', 'true');
    summary.append(number, make('span', '', t(title)));
    const content = make('div', 'guide-step-content');
    build(content);
    step.append(summary, content);
    step.open = steps.children.length === (previous ? openIndex : 0);
    animateDisclosure(step, content, () => {
      for (const other of steps.children) {
        const state = disclosures.get(other);
        if (other !== step && state?.open) state.setOpen(false);
      }
    });
    steps.append(step);
  };
  addStep('Add Daymerit', (content) => {
    content.append(
      make('p', '', t('On the web, open this menu:')),
      make('p', 'guide-menu', agent.menu),
    );
    const action = make('a', 'assistant-open', t('Open {assistant}', { assistant: agent.name }));
    action.href = agent.url;
    action.target = '_blank';
    action.rel = 'noopener noreferrer';
    content.append(action);
  });
  addStep('Paste the connection URL', (content) => {
    const fields = make('dl', 'guide-fields');
    for (const [label, value] of [
      ['Name', 'Daymerit'],
      ['Server URL', input.value],
      ...(id === 'grok' ? [] : [['Authentication', 'OAuth']]),
    ]) {
      const definition = make('dd', '', value || '');
      if (label === 'Server URL') {
        const stepCopy = make('button', 'guide-copy guide-field-copy', t('Copy'));
        stepCopy.type = 'button';
        stepCopy.setAttribute('aria-label', t('Copy') + ': ' + t('Connection URL'));
        stepCopy.addEventListener('click', () => void copyUrl(stepCopy));
        definition.append(stepCopy);
      }
      fields.append(make('dt', '', label || ''), definition);
    }
    content.append(fields);
    if (id !== 'grok')
      content.append(make('p', '', t('If asked, choose Automatic registration (DCR).')));
    content.append(make('p', '', t('No API key, client ID or client secret is needed.')));
    if (agent.create) content.append(make('p', 'guide-menu', agent.create));
  });
  addStep('Sign in and approve', (content) => {
    content.append(
      make(
        'p',
        '',
        t(
          'The assistant opens Daymerit. Sign in to the account you want to connect, review the requested access and approve.',
        ),
      ),
      make(
        'p',
        '',
        t(
          'Return to the assistant after approval. If you see a Connect button, click it to finish.',
        ),
      ),
    );
  });
  addStep('Test the connection', (content) => {
    content.append(
      make('p', '', t(agent.enable)),
      make('p', '', t('Start a new chat and try:')),
      make('blockquote', 'guide-prompt', t('Use Daymerit to show my events for today.')),
      make(
        'p',
        '',
        t(
          'The assistant should show your events, or say there are none. Manage or disconnect it in Settings → AI connections.',
        ),
      ),
    );
  });
  card.append(steps);
  const more = make('details', 'assistant-more'),
    helpContent = make('div', 'guide-help-content');
  more.append(make('summary', '', t('More help')));
  helpContent.append(
    make('p', '', t('Your workspace may need an administrator to add this connection.')),
  );
  const official = make('a', 'inline-link', t('Official instructions'));
  official.href = agent.help;
  official.target = '_blank';
  official.rel = 'noopener noreferrer';
  helpContent.append(official);
  more.append(helpContent);
  animateDisclosure(more, helpContent);
  card.append(more);
  shell.append(
    card,
    make(
      'p',
      'assistant-reassurance',
      t('Your calendar stays yours. Disconnect any time in Settings.'),
    ),
  );
  container.replaceChildren(shell);
  if (switching && !reducedMotion()) {
    const direction = assistantIds.indexOf(id) > previousIndex ? 1 : -1;
    const distance = (tabs.getBoundingClientRect().width - 8) / 3;
    indicator.animate(
      [
        { transform: `translateX(${previousIndex * distance}px)` },
        { transform: `translateX(${assistantIds.indexOf(id) * distance}px)` },
      ],
      { duration: 240, easing: 'cubic-bezier(.22,1,.36,1)' },
    );
    const height = card.getBoundingClientRect().height;
    if (previousHeight && Math.abs(height - previousHeight) > 1)
      card.animate([{ height: previousHeight + 'px' }, { height: height + 'px' }], {
        duration: 220,
        easing: 'cubic-bezier(.22,1,.36,1)',
      });
    steps.animate(
      [
        { opacity: 0, transform: `translateX(${direction * 6}px)` },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 180, easing: 'ease-out' },
    );
  }
}
