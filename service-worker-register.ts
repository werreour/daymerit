export function registerAppShell() {
  if (!('serviceWorker' in navigator)) return;
  if (new URL(location.href).searchParams.has('reset-sw')) {
    location.replace(
      '/sw-update.html?next=' +
        encodeURIComponent(location.pathname + location.search + location.hash),
    );
    return;
  }
  const url = new URL(location.href);
  if (url.searchParams.has('__dm_bust')) {
    url.searchParams.delete('__dm_bust');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }
  // A failed install must not prevent login or rendering.
  void navigator.serviceWorker
    .register('/sw.js', { updateViaCache: 'none' })
    .catch(() => undefined);
}
