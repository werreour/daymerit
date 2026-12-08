// Separate build entry: dictionaries load only when choosing a new password.
import { ZxcvbnFactory } from '@zxcvbn-ts/core';
import { adjacencyGraphs, dictionary as common } from '@zxcvbn-ts/language-common';
import { dictionary as english, translations } from '@zxcvbn-ts/language-en';

const checker = new ZxcvbnFactory({
  translations,
  graphs: adjacencyGraphs,
  dictionary: { ...common, ...english },
});
export function checkPasswordStrength(password: string, userInputs: string[] = []) {
  if (!password || password.length > 256) {
    return { score: 0, acceptable: false };
  }
  const { score } = checker.check(password, ['Daymerit', ...userInputs.filter(Boolean)]);
  // Match Shared Memory's acceptance threshold (zxcvbn scores range from 0 to 4).
  return { score, acceptable: score >= 2 };
}
