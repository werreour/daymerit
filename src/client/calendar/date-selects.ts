import { t } from '../i18n/register.js';
import { element } from '../ui/dom.js';
export function setupDateSelects() {
  const get = element;
  const trigger = get('month-trigger');
  const input = get('month-input');
  const list = get('month-options');
  let values: { label: string; value: string }[] = [];
  let index = 0;

  function close() {
    list.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('aria-activedescendant');
  }

  function highlight(next: number) {
    index = Math.max(0, Math.min(values.length - 1, next));
    [...list.children].forEach((option, i) => option.classList.toggle('highlighted', i === index));
    const option = list.children[index];
    if (!option) return;
    trigger.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block: 'nearest' });
  }

  function choose(selected: number) {
    const option = values[selected];
    if (!option) return;
    input.value = option.value;
    get('month-value').textContent = option.label;
    close();
    trigger.focus();
  }

  function open() {
    if (!values.length) return;
    list.replaceChildren(
      ...values.map(({ label, value }, i) => {
        const option = document.createElement('div');
        option.id = 'month-option-' + i;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', String(value === input.value));
        option.textContent = label;
        option.addEventListener('pointerdown', (event) => {
          event.preventDefault();
          choose(i);
        });
        return option;
      }),
    );
    list.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    highlight(
      Math.max(
        0,
        values.findIndex(({ value }) => value === input.value),
      ),
    );
  }

  trigger.addEventListener('click', () => (list.hidden ? open() : close()));
  trigger.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Tab') {
      close();
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      if (list.hidden) open();
      else if (event.key === 'Home') highlight(0);
      else if (event.key === 'End') highlight(values.length - 1);
      else highlight(index + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (list.hidden) open();
      else choose(index);
    }
  });
  document.addEventListener('pointerdown', (event) => {
    if (event.target instanceof Node && !get('month-select').contains(event.target)) close();
  });
  get('month-picker').addEventListener('close', close);
  return {
    sync(options: { label: string; value: string }[], selected: string) {
      close();
      values = options;
      input.value = values.some(({ value }) => value === selected)
        ? selected
        : (values[0]?.value ?? '');
      get('month-value').textContent =
        values.find(({ value }) => value === input.value)?.label ?? t('No entries yet');
      trigger.disabled = !values.length;
      const apply = get('month-form').querySelector<HTMLButtonElement>('[value="apply"]');
      if (apply) apply.disabled = !values.length;
    },
  };
}
