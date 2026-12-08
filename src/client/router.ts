export function createRouter<T>(
  parse: (url: URL) => T,
  format: (route: T) => string,
  render: (route: T) => void,
) {
  function read() {
    render(parse(new URL(location.href)));
  }

  window.addEventListener('popstate', read);

  return {
    destroy() {
      window.removeEventListener('popstate', read);
    },
    go(route: T, { replace = false } = {}) {
      const url = format(route);
      if (new URL(url, location.href).href === location.href) {
        return;
      }
      if (replace) {
        history.replaceState(history.state, '', url);
      } else {
        history.pushState({ ritm: true }, '', url);
      }
      read();
    },
    back(fallback: T) {
      if (!!history.state && typeof history.state === 'object' && 'ritm' in history.state) {
        history.back();
      } else {
        this.go(fallback, { replace: true });
      }
    },
  };
}
