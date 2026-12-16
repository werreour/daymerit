import { createPortal } from 'preact/compat';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n/register.js';
import { ModalSheet } from '../ui/ModalSheet.js';
import { icon, iconButton, sheetHandle } from '../ui/controls.styles.js';
import * as styles from './PreferencePicker.styles.js';

interface Props {
  id: string;
  label: string;
  value: string;
  options: readonly (readonly [string, string, string?])[];
  onSelect: (value: string) => void;
  disabled?: boolean;
  searchable?: boolean;
  row?: boolean;
  displayValue?: string;
}

function searchKey(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[_/]+/g, ' ').trim();
}

function Choices({ value, options, label, searchable, onSelect }: Props) {
  const [query, setQuery] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const filter = searchKey(query);
  const results = filter
    ? options.filter(([key, name, alias]) =>
        [name, alias ?? key].some((word) => searchKey(word).includes(filter)),
      )
    : options;
  useLayoutEffect(() => {
    const node = list.current;
    if (!node) {
      return;
    }
    const current = node.querySelector('button[aria-pressed=true]');
    node.scrollTop =
      !filter && current instanceof HTMLElement
        ? current.offsetTop - (node.clientHeight - current.offsetHeight) / 2
        : 0;
  }, [filter]);
  function move(event: KeyboardEvent) {
    const container = list.current;
    if (!container || event.isComposing) {
      return;
    }
    const buttons = Array.from(container.querySelectorAll('button'));
    const index = buttons.findIndex((button) => button === event.target);
    if (index < 0 && event.key !== 'ArrowDown') {
      return;
    }
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: buttons.length - 1 };
    const target = Object.entries(next).find(([key]) => key === event.key);
    if (target) {
      event.preventDefault();
      buttons[target[1]]?.focus();
    }
  }
  return (
    <>
      {searchable && (
        <input
          class={styles.search}
          type="search"
          aria-label={t('Search time zones')}
          placeholder={t('Search time zones')}
          value={query}
          onInput={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={move}
        />
      )}
      <div ref={list} class={styles.list} role="group" aria-label={label} onKeyDown={move}>
        {results.map(([key, name]) => (
          <button
            type="button"
            key={key}
            value={key}
            aria-pressed={key === value}
            onClick={() => onSelect(key)}
          >
            {name}
            {key === value && (
              <svg class={icon} viewBox="0 0 24 24" aria-hidden="true">
                <path d="m5 12 4 4 10-10" />
              </svg>
            )}
          </button>
        ))}
        {!results.length && <p role="status">{t('No matching time zones')}</p>}
      </div>
    </>
  );
}

export function PreferencePicker(props: Props) {
  const { id, label, options, value, disabled } = props;
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const selected = props.displayValue ?? options.find(([key]) => key === value)?.[1];
  function choose(key: string) {
    close();
    if (key !== value) {
      props.onSelect(key);
    }
  }
  // Keep the picker outside Settings so its own backdrop and focus trap survive
  // when the parent sheet becomes inert.
  return (
    <>
      <button
        class={props.row ? styles.row : styles.trigger}
        id={id}
        type="button"
        aria-disabled={disabled}
        value={value}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (!disabled) {
            setOpen(true);
          }
        }}
      >
        <span>
          <span>{label}</span>
          <strong>
            {selected?.split('/').flatMap((part, i) => (i ? ['/', <wbr />, part] : [part])) ?? '—'}
          </strong>
        </span>
        <svg class={icon} aria-hidden="true">
          <use href={props.row ? '#icon-next' : '#icon-down'} />
        </svg>
      </button>
      {createPortal(
        <ModalSheet
          id={`${id}-picker`}
          open={open}
          layer="top"
          className={styles.sheet}
          ariaLabel={label}
          onDismiss={close}
          useCloseWatcher
        >
          <header data-sheet-handle>
            <span class={sheetHandle} aria-hidden="true" />
            <div>
              <h2>{label}</h2>
              <button type="button" class={iconButton} aria-label={t('Close')} onClick={close}>
                <svg class={icon} viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m6 6 12 12M6 18 18 6" />
                </svg>
              </button>
            </div>
          </header>
          <Choices {...props} onSelect={choose} />
        </ModalSheet>,
        document.body,
      )}
    </>
  );
}
