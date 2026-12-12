import { cx } from '@linaria/core';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getLanguage, t } from '../i18n/register.js';
import { calendarStore, navigationStore, sessionStore } from '../stores/index.js';
import { dialogActions, icon, iconButton, sheetHandle } from '../ui/controls.styles.js';
import { ModalSheet } from '../ui/ModalSheet.js';
import { capitalize, format, iso } from './model.js';
import * as styles from './MonthPickerDialog.styles.js';

interface MonthOption {
  value: string;
  label: string;
}

function nextIndex(key: string, current: number, length: number): number {
  if (key === 'Home') {
    return 0;
  }
  if (key === 'End') {
    return Math.max(0, length - 1);
  }
  return Math.max(0, Math.min(length - 1, current + (key === 'ArrowDown' ? 1 : -1)));
}

function handleSelectKey(
  event: KeyboardEvent,
  listOpen: boolean,
  highlighted: number,
  length: number,
  actions: {
    openList: () => void;
    closeList: () => void;
    highlight: (updater: (prev: number) => number) => void;
    choose: (index: number) => void;
  },
) {
  if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented && listOpen) {
    event.preventDefault();
    event.stopPropagation();
    actions.closeList();
    return;
  }
  if (event.key === 'Tab') {
    actions.closeList();
    return;
  }
  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    if (!listOpen) {
      actions.openList();
    } else {
      actions.highlight((prev) => nextIndex(event.key, prev, length));
    }
    return;
  }
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (listOpen) {
      actions.choose(highlighted);
    } else {
      actions.openList();
    }
  }
}

function MonthOptionsList({
  options,
  selectedValue,
  listOpen,
  highlighted,
  onChoose,
}: {
  options: MonthOption[];
  selectedValue: string;
  listOpen: boolean;
  highlighted: number;
  onChoose: (index: number) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (listOpen) {
      listRef.current?.children[highlighted]?.scrollIntoView({ block: 'nearest' });
    }
  }, [listOpen, highlighted]);

  return (
    <div
      ref={listRef}
      class={styles.selectOptions}
      id="month-options"
      role="listbox"
      aria-labelledby="month-label"
      hidden={!listOpen}
    >
      {options.map((option, index) => (
        <div
          key={option.value}
          id={`month-option-${index}`}
          role="option"
          aria-selected={option.value === selectedValue ? 'true' : 'false'}
          class={index === highlighted ? styles.optionHighlighted : undefined}
          onPointerDown={(event) => {
            if (event.pointerType === 'mouse' && event.button === 0) {
              event.preventDefault();
            }
          }}
          onClick={() => onChoose(index)}
        >
          {option.label}
        </div>
      ))}
    </div>
  );
}

function MonthSelectField({
  options,
  selectedValue,
  listOpen,
  highlighted,
  onOpenList,
  onCloseList,
  onHighlight,
  onChoose,
}: {
  options: MonthOption[];
  selectedValue: string;
  listOpen: boolean;
  highlighted: number;
  onOpenList: () => void;
  onCloseList: () => void;
  onHighlight: (updater: (prev: number) => number) => void;
  onChoose: (index: number) => void;
}) {
  const selectRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!listOpen) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !selectRef.current?.contains(event.target)) {
        onCloseList();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [listOpen, onCloseList]);

  const chooseAndFocus = (index: number) => {
    onChoose(index);
    triggerRef.current?.focus();
  };

  const selectedLabel =
    options.find(({ value }) => value === selectedValue)?.label ?? t('No entries yet');

  return (
    <div ref={selectRef} class={styles.selectField} id="month-select">
      <label id="month-label" htmlFor="month-trigger">
        {t('Month and year')}
      </label>
      <input id="month-input" type="hidden" value={selectedValue} />
      <button
        ref={triggerRef}
        type="button"
        class={styles.selectTrigger}
        id="month-trigger"
        role="combobox"
        aria-labelledby="month-label"
        aria-haspopup="listbox"
        aria-controls="month-options"
        aria-expanded={listOpen ? 'true' : 'false'}
        aria-activedescendant={
          listOpen && highlighted >= 0 && highlighted < options.length
            ? `month-option-${highlighted}`
            : undefined
        }
        disabled={!options.length}
        autoFocus
        onClick={() => (listOpen ? onCloseList() : onOpenList())}
        onKeyDown={(event) =>
          handleSelectKey(event, listOpen, highlighted, options.length, {
            openList: onOpenList,
            closeList: onCloseList,
            highlight: onHighlight,
            choose: chooseAndFocus,
          })
        }
      >
        <span id="month-value">{selectedLabel}</span>
        <svg class={icon} aria-hidden="true">
          <use href="#icon-down" />
        </svg>
      </button>
      <MonthOptionsList
        options={options}
        selectedValue={selectedValue}
        listOpen={listOpen}
        highlighted={highlighted}
        onChoose={chooseAndFocus}
      />
    </div>
  );
}

function buildMonthOptions(availableMonths: string[]): MonthOption[] {
  return [...availableMonths].reverse().map((value) => ({
    value,
    label: capitalize(
      format(new Date(`${value}-01T00:00:00Z`), { month: 'long', year: 'numeric' }),
    ),
  }));
}

function defaultPickerMonth(availableMonths: string[], anchorMonth: string): string {
  return availableMonths.includes(anchorMonth) ? anchorMonth : (availableMonths.at(-1) ?? '');
}

function useMonthPickerState(
  availableMonths: string[],
  anchorMonth: string,
  monthPickerOpen: boolean,
) {
  const wasOpenRef = useRef(false);
  const [selectedValue, setSelectedValue] = useState('');
  const [listOpen, setListOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);

  useLayoutEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = monthPickerOpen;
    if (!monthPickerOpen) {
      return;
    }
    if (!wasOpen) {
      setSelectedValue(defaultPickerMonth(availableMonths, anchorMonth));
      setListOpen(false);
      setHighlighted(0);
      return;
    }
    setSelectedValue((current) =>
      availableMonths.includes(current)
        ? current
        : defaultPickerMonth(availableMonths, anchorMonth),
    );
    if (!availableMonths.length) {
      setListOpen(false);
      setHighlighted(0);
    } else {
      setHighlighted((current) => Math.max(0, Math.min(current, availableMonths.length - 1)));
    }
  }, [monthPickerOpen, anchorMonth, availableMonths]);

  const activeValue = availableMonths.includes(selectedValue)
    ? selectedValue
    : defaultPickerMonth(availableMonths, anchorMonth);
  const activeListOpen = listOpen && availableMonths.length > 0;
  const activeHighlighted = availableMonths.length
    ? Math.max(0, Math.min(highlighted, availableMonths.length - 1))
    : 0;

  return {
    selectedValue: activeValue,
    setSelectedValue,
    listOpen: activeListOpen,
    setListOpen,
    highlighted: activeHighlighted,
    setHighlighted,
  };
}

function navigateToPickedMonth(selectedValue: string, onClose: () => void) {
  onClose();
  navigationStore.navigate({
    view: 'month',
    anchor: new Date(`${selectedValue}-01T00:00:00Z`),
    screen: 'calendar',
  });
}

function MonthPickerForm({
  options,
  selectedValue,
  listOpen,
  highlighted,
  onSubmit,
  onClose,
  onOpenList,
  onCloseList,
  onHighlight,
  onChoose,
}: {
  options: MonthOption[];
  selectedValue: string;
  listOpen: boolean;
  highlighted: number;
  onSubmit: (event: SubmitEvent) => void;
  onClose: () => void;
  onOpenList: () => void;
  onCloseList: () => void;
  onHighlight: (updater: (prev: number) => number) => void;
  onChoose: (index: number) => void;
}) {
  return (
    <form method="dialog" id="month-form" onSubmit={onSubmit}>
      <div class={styles.monthPickerHeading} data-sheet-handle="">
        <div class={sheetHandle} data-sheet-handle="" aria-hidden="true" />
        <div class={styles.monthPickerHeadingRow}>
          <h2 id="month-picker-title" data-sheet-handle="">
            {t('Choose a month')}
          </h2>
          <button
            type="button"
            id="month-picker-close"
            class={cx(iconButton, styles.monthPickerClose)}
            aria-label={t('Close')}
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </div>
      <div class={styles.monthFields}>
        <MonthSelectField
          options={options}
          selectedValue={selectedValue}
          listOpen={listOpen}
          highlighted={highlighted}
          onOpenList={onOpenList}
          onCloseList={onCloseList}
          onHighlight={onHighlight}
          onChoose={onChoose}
        />
      </div>
      <div class={dialogActions}>
        <button type="submit" value="cancel" formNoValidate>
          {t('Cancel')}
        </button>
        <button type="submit" value="apply" disabled={!options.length}>
          {t('Open')}
        </button>
      </div>
    </form>
  );
}

function selectedOptionIndex(options: MonthOption[], selectedValue: string): number {
  return Math.max(
    0,
    options.findIndex(({ value }) => value === selectedValue),
  );
}

function useMonthPickerOptions(active: boolean) {
  const availableMonths = active
    ? calendarStore.availableMonths.value
    : calendarStore.availableMonths.peek();
  const route = active ? navigationStore.route.value : navigationStore.route.peek();
  const language = getLanguage();
  const options = useMemo(() => {
    void language;
    return active ? buildMonthOptions(availableMonths) : [];
  }, [active, availableMonths, language]);
  const anchorMonth = iso(route.monthAnchor ?? route.anchor).slice(0, 7);
  return { availableMonths, options, anchorMonth };
}

export function MonthPickerDialog() {
  const oauthRequest = sessionStore.oauthRequest.value;
  const monthPickerOpen = sessionStore.monthPickerOpen.value && !oauthRequest;
  const { availableMonths, options, anchorMonth } = useMonthPickerOptions(monthPickerOpen);
  const accountId = sessionStore.accountId.value;
  const picker = useMonthPickerState(availableMonths, anchorMonth, monthPickerOpen);
  const { selectedValue, setSelectedValue, listOpen, setListOpen, highlighted, setHighlighted } =
    picker;

  const handleClose = useCallback(() => {
    setListOpen(false);
    sessionStore.setMonthPickerOpen(false);
  }, [setListOpen]);

  const handleEscape = useCallback(() => {
    if (listOpen) {
      setListOpen(false);
      return;
    }
    handleClose();
  }, [listOpen, setListOpen, handleClose]);

  const handleSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (event.submitter instanceof HTMLButtonElement && event.submitter.value === 'cancel') {
      handleClose();
      return;
    }
    if (selectedValue) {
      navigateToPickedMonth(selectedValue, handleClose);
    }
  };

  const openList = () => {
    if (!options.length) {
      return;
    }
    setHighlighted(selectedOptionIndex(options, selectedValue));
    setListOpen(true);
  };

  const chooseOption = (index: number) => {
    const option = options[index];
    if (option) {
      setSelectedValue(option.value);
    }
    setListOpen(false);
  };

  return (
    <ModalSheet
      id="month-picker"
      open={monthPickerOpen}
      immediate={Boolean(oauthRequest)}
      swipeEnabled={!listOpen}
      useCloseWatcher
      className={styles.monthPickerDialog}
      ariaLabelledBy="month-picker-title"
      resetKey={accountId ?? 'signed-out'}
      onDismiss={handleClose}
      onEscape={handleEscape}
    >
      <MonthPickerForm
        options={options}
        selectedValue={selectedValue}
        listOpen={listOpen}
        highlighted={highlighted}
        onSubmit={handleSubmit}
        onClose={handleClose}
        onOpenList={openList}
        onCloseList={() => setListOpen(false)}
        onHighlight={setHighlighted}
        onChoose={chooseOption}
      />
    </ModalSheet>
  );
}
