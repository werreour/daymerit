export function registerAppShell() {
  if (!('serviceWorker' in navigator)) {
    return;
  }
  if (new URL(location.href).searchParams.has('reset-sw')) {
    location.replace(
      `/sw-update.html#next=${encodeURIComponent(
        location.pathname + location.search + location.hash,
      )}`,
    );
    return;
  }
  const url = new URL(location.href);
  if (url.searchParams.has('__dm_bust')) {
    url.searchParams.delete('__dm_bust');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }
  // A failed install must not prevent login or rendering.
  void (async () => {
    const existing = await navigator.serviceWorker.getRegistration('/');
    if (
      existing?.active?.scriptURL === new URL('/sw.js', location.origin).href &&
      existing.updateViaCache === 'none'
    ) {
      // Explicitly check the script even when an old controller never checks
      // version.json. Do not rely solely on browser-scheduled update timing.
      await existing.update();
    } else {
      await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    }
  })().catch(() => undefined);
}
