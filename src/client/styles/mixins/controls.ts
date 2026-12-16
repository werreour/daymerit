/** Join a CSS template fragment without emitting a runtime class name. */
export const fragment = (strings: TemplateStringsArray, ...values: (string | number)[]): string => {
  let out = strings[0] ?? '';
  for (let index = 0; index < values.length; index += 1) {
    out += `${values[index] ?? ''}${strings[index + 1] ?? ''}`;
  }
  return out;
};

/** Native-style tap scale and smooth color transitions for interactive controls. */
export const tapTransition = fragment`
  transition:
    transform 140ms ease,
    background-color 140ms ease,
    color 140ms ease;

  &:active {
    transform: scale(0.97);
  }
`;

/** Clean disclosure <summary> reset without native browser markers. */
export const cleanSummary = fragment`
  cursor: pointer;
  list-style: none;

  &::-webkit-details-marker {
    display: none;
  }
`;

// Anchor the highlight to a grid cell so it follows wrapped labels at any width.
export const slidingSelection = fragment`
  position: relative;
  isolation: isolate;
  /* Keep both labels legible while the highlight travels between them. */
  :root.dark & {
    --lime: var(--accent-hover);
    --on-lime: var(--ink);
  }
  :root.dark &::before {
    box-shadow: inset 0 0 0 1px var(--accent-border);
  }
  &::before {
    content: '';
    position: absolute;
    grid-area: 1 / 1 / 2 / 2;
    inset: 0;
    z-index: -1;
    border-radius: 9px;
    background: var(--lime);
    box-shadow: var(--card-shadow);
    transition: transform 210ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  &:has(> :nth-child(2)[aria-pressed='true'], > label:nth-child(2) input:checked)::before {
    transform: translateX(calc(100% + 4px));
  }
  &:has(> :nth-child(3)[aria-pressed='true'], > label:nth-child(3) input:checked)::before {
    transform: translateX(calc(200% + 8px));
  }
`;
