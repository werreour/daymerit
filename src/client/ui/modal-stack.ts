import { signal } from '@preact/signals';

export interface ModalStackEntry {
  id: string;
  layer: 'default' | 'top';
  inertBackground?: boolean | undefined;
  ownsBackdrop?: boolean | undefined;
  onEscape: () => void;
}

const entries: ModalStackEntry[] = [];
export const modalStackVersion = signal(0);

let escapeListenerAttached = false;

function handleDocumentKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) {
    return;
  }
  const top = entries.at(-1);
  if (!top) {
    return;
  }
  event.preventDefault();
  top.onEscape();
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
    if (!escapeListenerAttached) {
      document.addEventListener('keydown', handleDocumentKeyDown);
      escapeListenerAttached = true;
    }
  } else if (escapeListenerAttached) {
    document.removeEventListener('keydown', handleDocumentKeyDown);
    escapeListenerAttached = false;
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
  const hadPeer = entries.some((item) => item.id !== entry.id && item.ownsBackdrop !== false);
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

export function hasOtherOpenModalSheet(id: string): boolean {
  return entries.some((entry) => entry.id !== id && entry.ownsBackdrop !== false);
}
