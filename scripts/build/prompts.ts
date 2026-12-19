import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import Handlebars from 'handlebars';
import type { prompts } from '#prompts';

const files = {
  system: 'system',
  help: 'help',
  messenger: 'messenger',
  eventScoring: 'event-scoring',
  routing: 'routing',
  summary: 'summary',
  opening: 'opening',
  confirmation: 'confirmation',
  transcript: 'transcript',
  recap: 'recap',
  missingReceipt: 'missing-receipt',
  missingLookup: 'missing-lookup',
} satisfies Record<keyof typeof prompts, string>;

async function compile(name: string, file: string) {
  const path = new URL(`../../src/server/use-cases/bot/prompts/${file}.hbs.md`, import.meta.url);
  const markdown = (await readFile(path, 'utf8')).replaceAll('\r\n', '\n').trim();
  // Preserve the original paragraph boundaries, including partial and retry separators.
  const text = name === 'system' || name === 'recap' ? markdown : markdown.replaceAll('\n', ' ');
  const prefix = name.startsWith('missing') ? '\n' : '';
  const suffix = name === 'help' || name === 'messenger' ? '\n' : '';
  const source = prefix + text + suffix;
  if (!source.includes('{{')) {
    return `const ${name} = () => ${JSON.stringify(source)};`;
  }
  const compiled = Handlebars.precompile(source, { strict: true, noEscape: true });
  if (typeof compiled !== 'string') {
    throw Error(`Unexpected Handlebars output for ${name}`);
  }
  return `const ${name} = Handlebars.template(${compiled});`;
}

// Workers and Node load the same precompiled functions. No compiler runs during a turn.
const functions = await Promise.all(
  Object.entries(files).map(([name, file]) => compile(name, file)),
);
const moduleText = `import Handlebars from 'handlebars/runtime.js';
${functions.join('\n')}
const options = { partials: { help, messenger, eventScoring: () => eventScoring() + "\\n" } };
export const prompts = {
  ${Object.keys(files)
    .filter((name) => name !== 'system')
    .join(', ')},
  system: (args) => system(args, options),
};
`;
const output = 'output/worker-prompts.js';
const temporary = `${output}.${process.pid}.tmp`;
await mkdir('output', { recursive: true });
await writeFile(temporary, moduleText);
await rename(temporary, output);
