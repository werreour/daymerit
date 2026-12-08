import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n/register.js';
import { calendarStore, navigationStore, sessionStore } from '../stores/index.js';
import { dialogActions, icon } from '../ui/controls.styles.js';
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
  if (event.key === 'Escape' && listOpen) {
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
  dialogRef: { current: HTMLDialogElement | null },
  availableMonths: string[],
  anchorMonth: string,
  monthPickerOpen: boolean,
) {
  const wasOpenRef = useRef(false);
  const [selectedValue, setSelectedValue] = useState('');
  const [listOpen, setListOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = monthPickerOpen;
    if (!dialog) {
      return;
    }
    if (monthPickerOpen) {
      if (!wasOpen) {
        setSelectedValue(defaultPickerMonth(availableMonths, anchorMonth));
        setListOpen(false);
        setHighlighted(0);
      } else {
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
      }
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [dialogRef, monthPickerOpen, anchorMonth, availableMonths]);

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

export function MonthPickerDialog() {
  const availableMonths = calendarStore.availableMonths.value;
  const route = navigationStore.route.value;
  const monthPickerOpen = sessionStore.monthPickerOpen.value;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const options = buildMonthOptions(availableMonths);
  const anchorMonth = iso(route.monthAnchor ?? route.anchor).slice(0, 7);
  const { selectedValue, setSelectedValue, listOpen, setListOpen, highlighted, setHighlighted } =
    useMonthPickerState(dialogRef, availableMonths, anchorMonth, monthPickerOpen);

  const handleSubmit = (event: SubmitEvent) => {
    if (event.submitter instanceof HTMLButtonElement && event.submitter.value === 'cancel') {
      return;
    }
    event.preventDefault();
    if (!selectedValue) {
      return;
    }
    sessionStore.setMonthPickerOpen(false);
    navigationStore.navigate({
      view: 'month',
      anchor: new Date(`${selectedValue}-01T00:00:00Z`),
      screen: 'calendar',
    });
  };

  const openList = () => {
    if (!options.length) {
      return;
    }
    setHighlighted(
      Math.max(
        0,
        options.findIndex(({ value }) => value === selectedValue),
      ),
    );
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
    <dialog
      ref={dialogRef}
      id="month-picker"
      class={styles.monthPickerDialog}
      aria-labelledby="month-picker-title"
      onCancel={(event) => {
        if (listOpen) {
          event.preventDefault();
          setListOpen(false);
        }
      }}
      onClose={() => {
        setListOpen(false);
        sessionStore.setMonthPickerOpen(false);
      }}
    >
      <form method="dialog" id="month-form" onSubmit={handleSubmit}>
        <h2 id="month-picker-title">{t('Choose a month')}</h2>
        <div class={styles.monthFields}>
          <MonthSelectField
            options={options}
            selectedValue={selectedValue}
            listOpen={listOpen}
            highlighted={highlighted}
            onOpenList={openList}
            onCloseList={() => setListOpen(false)}
            onHighlight={setHighlighted}
            onChoose={chooseOption}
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
    </dialog>
  );
}
