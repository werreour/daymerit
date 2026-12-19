import * as z from 'zod';

const reference = z.uuid();
function replaceHash(hash: string) {
  history.replaceState(history.state, '', location.pathname + location.search + hash);
}

// A request ID can restore the code prompt in this same session. It cannot
// approve a change. The link's proof is kept in memory only.
export function readChangeLocation() {
  const fragment = new URLSearchParams(location.hash.slice(1));
  const value = fragment.get('change');
  if (value === null) {
    return null;
  }
  const [challenge, proof, ...extra] = value.split('.');
  const parsed = reference.safeParse(challenge);
  if (!parsed.success || extra.length || (proof !== undefined && !/^[a-f0-9]{43}$/.test(proof))) {
    replaceHash('');
    return null;
  }
  replaceHash(`#change=${parsed.data}`);
  return { challenge: parsed.data, proof };
}

export function forgetChangeLocation(challenge: string, previous = '') {
  if (location.hash === `#change=${challenge}`) {
    replaceHash(previous);
  }
}

export function markChangeLocation(challenge: string) {
  const previous = location.hash;
  replaceHash(`#change=${challenge}`);
  return () => forgetChangeLocation(challenge, previous);
}
