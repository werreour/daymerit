import * as z from 'zod';

const marker = z.looseObject({ whatsappUntil: z.number().positive() });

// Before load, automatic navigation can replace the app's history entry.
// Leave the manual link available while waiting and recheck cancellation.
export function openWhatsAppHere(url: URL, expiresAt: number, isPending: () => boolean) {
  function navigate() {
    if (isPending() && Date.now() < expiresAt && !document.hidden) {
      navigateToChat(url, expiresAt);
    }
  }
  if (document.readyState === 'complete') {
    navigate();
  } else {
    window.addEventListener('load', () => setTimeout(navigate, 0), { once: true });
  }
}

// Only the deadline belongs in this history entry. The app's HTTP-only
// cookie identifies the pending request, including after a full Back load.
function navigateToChat(url: URL, expiresAt: number) {
  try {
    history.replaceState({ ...history.state, whatsappUntil: expiresAt }, '');
    location.assign(url.href);
  } catch {
    // Embedded browsers can refuse external navigation. Keep the link usable.
    clearWhatsAppReturn();
  }
}

export function clearWhatsAppReturn() {
  const parsed = marker.safeParse(history.state);
  if (parsed.success) {
    const { whatsappUntil: _deadline, ...state } = parsed.data;
    try {
      history.replaceState(state, '');
    } catch {
      // A history write failure must not interrupt approval or cancellation.
    }
  }
}

export function pendingWhatsAppReturn() {
  const result = marker.safeParse(history.state);
  if (!result.success) {
    return;
  }
  const deadline = result.data.whatsappUntil;
  if (
    deadline > Date.now() &&
    location.pathname === '/' &&
    !location.hash &&
    !new URL(location.href).searchParams.has('oauth')
  ) {
    return deadline;
  }
  clearWhatsAppReturn();
}
