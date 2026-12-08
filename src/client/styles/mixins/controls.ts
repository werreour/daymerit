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
