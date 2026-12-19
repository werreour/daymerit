// Keep the first layout stable on fast connections without making an
// unavailable font a prerequisite for sign-in or calendar rendering.
export async function revealDocument() {
  await Promise.race([
    document.fonts.ready.catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, 300)),
  ]);
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
  document.documentElement.removeAttribute('data-booting');
}
