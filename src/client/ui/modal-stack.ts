import { signal } from '@preact/signals';

export interface ModalStackEntry {
  id: string;
  layer: 'default' | 'top';
  inertBackground?: boolean | undefined;
  ownsBackdrop?: boolean | undefined;
  onEscape: () => void;
  sheet?: HTMLElement | null;
}

const entries: ModalStackEntry[] = [];
export const modalStackVersion = signal(0);

let keyListenerAttached = false;

function containTab(event: KeyboardEvent, sheet: HTMLElement) {
  const controls = Array.from(
    sheet.querySelectorAll<HTMLElement>(
      'a[href],button,input,select,textarea,summary,[tabindex],[contenteditable="true"]',
    ),
  ).filter(
    (control) =>
      control.tabIndex >= 0 &&
      !control.matches(':disabled') &&
      !control.closest('[hidden],[inert]') &&
      control.getClientRects().length > 0 &&
      getComputedStyle(control).visibility === 'visible',
  );
  const first = controls.at(0);
  const last = controls.at(-1);
  const active = document.activeElement;
  const edge = event.shiftKey ? first : last;
  if (active instanceof HTMLElement && controls.includes(active) && edge !== active) {
    return;
  }
  event.preventDefault();
  ((event.shiftKey ? last : first) ?? sheet).focus();
}

function handleDocumentKeyDown(event: KeyboardEvent) {
  const top = entries.at(-1);
  if (!top || event.defaultPrevented || event.isComposing) {
    return;
  }
  if (event.key === 'Tab' && top.sheet) {
    containTab(event, top.sheet);
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    top.onEscape();
  }
}

function syncDocumentModality() {
  if (typeof document === 'undefined') {
    return;
  }
  const hasAny = entries.length > 0;
  const hasInertModal = entries.some((entry) => entry.inertBackground !== false);
  const appRoot = document.getElementById('app');
  if (appRoot) {
    for (const child of appRoot.children) {
      if (child instanceof HTMLElement && child.dataset.modalRoot !== 'true') {
        child.inert = hasInertModal;
      }
    }
  }
  if (hasInertModal) {
    document.documentElement.dataset.modalOpen = 'true';
  } else {
    delete document.documentElement.dataset.modalOpen;
  }
  if (hasAny) {
    if (!keyListenerAttached) {
      document.addEventListener('keydown', handleDocumentKeyDown);
      keyListenerAttached = true;
    }
  } else if (keyListenerAttached) {
    document.removeEventListener('keydown', handleDocumentKeyDown);
    keyListenerAttached = false;
  }
}

function sortStack() {
  entries.sort((a, b) => {
    const rankA = a.layer === 'top' ? 1 : 0;
    const rankB = b.layer === 'top' ? 1 : 0;
    return rankA - rankB;
  });
}

export function registerModalSheet(entry: ModalStackEntry): { inheritedBackdrop: boolean } {
  const hadPeer = entries.some(
    (item) => item.layer === entry.layer && item.id !== entry.id && item.ownsBackdrop !== false,
  );
  const existingIndex = entries.findIndex((item) => item.id === entry.id);
  if (existingIndex >= 0) {
    entries[existingIndex] = entry;
  } else {
    entries.push(entry);
  }
  sortStack();
  syncDocumentModality();
  modalStackVersion.value += 1;
  return { inheritedBackdrop: hadPeer };
}

export function updateModalSheetEscape(id: string, onEscape: () => void) {
  const found = entries.find((item) => item.id === id);
  if (found) {
    found.onEscape = onEscape;
  }
}

export function unregisterModalSheet(id: string) {
  const index = entries.findIndex((item) => item.id === id);
  if (index < 0) {
    return;
  }
  entries.splice(index, 1);
  syncDocumentModality();
  modalStackVersion.value += 1;
}

export function isTopModalSheet(id: string): boolean {
  return entries.at(-1)?.id === id;
}

export function hasOpenModalSheet(): boolean {
  return entries.some((entry) => entry.ownsBackdrop !== false);
}

// Keep the parent dimmed while a picker fades out. Only peers in the same
// layer hand off their backdrop when one sheet replaces another.
export function ownsSheetBackdrop(id: string, layer: ModalStackEntry['layer'], open: boolean) {
  const owner = entries.findLast((entry) => entry.layer === layer && entry.ownsBackdrop !== false);
  return owner ? owner.id === id : !open;
}
