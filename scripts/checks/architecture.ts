import { readFile } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const config = ts.getParsedCommandLineOfConfigFile(
  'tsconfig.json',
  {},
  {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic(diagnostic) {
      throw Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
    },
  },
);
if (!config) {
  throw Error('Cannot read the TypeScript configuration.');
}
const compilerOptions = config.options;
const moduleCache = ts.createModuleResolutionCache(process.cwd(), (file) => file, compilerOptions);

const SRC_ROOT = path.resolve('src');
const ALLOWED_LAYERS: Readonly<Record<string, readonly string[]>> = {
  client: ['client', 'browser', 'shared', 'sw/browser'],
  browser: ['browser', 'shared'],
  site: ['site', 'browser', 'shared'],
  'stats/client': ['stats/client', 'browser', 'shared'],
  'stats/server': ['stats/server', 'server', 'shared'],
  server: ['server', 'shared'],
  shared: ['shared'],
  'sw/browser': ['browser', 'sw/browser', 'sw/shared', 'shared'],
  'sw/worker': ['sw/worker', 'sw/shared', 'shared'],
  'sw/shared': ['sw/shared', 'shared'],
};

function collectSourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(file));
    } else if (/\.tsx?$/.test(file)) {
      files.push(file);
    }
  }
  return files;
}

function layerOf(file: string): string {
  const parts = path.relative(SRC_ROOT, file).split(path.sep);
  if (parts[0] === 'sw' || parts[0] === 'stats') {
    return `${parts[0]}/${parts[1]}`;
  }
  return parts[0] || '';
}

function isForbiddenServerImport(file: string, target: string): boolean {
  const sourceParts = path.relative(SRC_ROOT, file).split(path.sep);
  const targetParts = path.relative(SRC_ROOT, target).split(path.sep);
  const area = sourceParts[1];
  const targetArea = targetParts[1];
  const storageToApplication =
    (area === 'core' || area === 'models') && (targetArea === 'use-cases' || targetArea === 'http');
  const applicationToHttp = area === 'use-cases' && targetArea === 'http';
  const httpToOrm = area === 'http' && targetArea === 'models' && targetParts[2] === 'orm';
  const coreToModels = area === 'core' && targetArea === 'models';
  return storageToApplication || applicationToHttp || httpToOrm || coreToModels;
}

function isTypeOnlyImport(node: ts.ImportDeclaration): boolean {
  const clause = node.importClause;
  if (!clause) {
    return false;
  }
  if (clause.isTypeOnly) {
    return true;
  }
  const names = clause.namedBindings;
  return (
    Boolean(names) &&
    ts.isNamedImports(names!) &&
    !clause.name &&
    names.elements.length > 0 &&
    names.elements.every((element) => element.isTypeOnly)
  );
}

function resolveDependency(
  file: string,
  specifier: string,
  typeOnly: boolean,
  dependencies: string[],
  problems: string[],
): void {
  if (!specifier.startsWith('.') && !specifier.startsWith('#')) {
    return;
  }
  const resolution = ts.resolveModuleName(
    specifier,
    file,
    compilerOptions,
    ts.sys,
    moduleCache,
  ).resolvedModule;
  // CSS imports are handled by Linaria/esbuild, rather than TypeScript module resolution.
  if (!resolution && specifier.endsWith('.css')) {
    return;
  }
  // Wrangler loads local font modules as bytes. Still check their path and layer.
  const resolved =
    resolution?.resolvedFileName ??
    (specifier.endsWith('.ttf') ? path.resolve(path.dirname(file), specifier) : undefined);
  if (!resolved || !ts.sys.fileExists(resolved)) {
    problems.push(`${path.relative(SRC_ROOT, file)}: unresolved module ${specifier}`);
    return;
  }
  const target = path.resolve(resolved);
  const sourceLayer = layerOf(file);
  const targetLayer = layerOf(target);
  if (!ALLOWED_LAYERS[sourceLayer]?.includes(targetLayer)) {
    problems.push(
      `${path.relative(SRC_ROOT, file)} cannot import ${path.relative(SRC_ROOT, target)}`,
    );
  }
  if (!typeOnly && sourceLayer === 'server' && targetLayer === 'server') {
    if (isForbiddenServerImport(file, target)) {
      problems.push(
        `${path.relative(SRC_ROOT, file)} cannot depend on ${path.relative(SRC_ROOT, target)}`,
      );
    }
  }
  if (!typeOnly) {
    dependencies.push(target);
  }
}

function inspectNode(
  node: ts.Node,
  file: string,
  dependencies: string[],
  problems: string[],
): void {
  if (
    ts.isPropertyAccessExpression(node) &&
    node.name.text === 'prepare' &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'DB' &&
    layerOf(file) === 'server' &&
    path.relative(SRC_ROOT, file).split(path.sep)[1] !== 'models'
  ) {
    problems.push(`${path.relative(SRC_ROOT, file)} must prepare D1 statements in server/models`);
  }
  if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
    resolveDependency(
      file,
      node.moduleSpecifier.text,
      isTypeOnlyImport(node),
      dependencies,
      problems,
    );
  } else if (
    ts.isExportDeclaration(node) &&
    node.moduleSpecifier &&
    ts.isStringLiteral(node.moduleSpecifier)
  ) {
    resolveDependency(file, node.moduleSpecifier.text, node.isTypeOnly, dependencies, problems);
  } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
    const argument = node.arguments[0];
    if (argument && ts.isStringLiteral(argument)) {
      resolveDependency(file, argument.text, false, dependencies, problems);
    }
  }
  ts.forEachChild(node, (child) => inspectNode(child, file, dependencies, problems));
}

async function inspectSourceFile(file: string, problems: string[]): Promise<string[]> {
  const source = ts.createSourceFile(
    file,
    await readFile(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const dependencies: string[] = [];
  inspectNode(source, file, dependencies, problems);
  return dependencies;
}

function findRuntimeCycles(graph: Map<string, string[]>, problems: string[]): void {
  const complete = new Set<string>();
  const active = new Set<string>();

  function visit(file: string, chain: string[]): void {
    if (active.has(file)) {
      const cycle = [...chain, file].map((item) => path.relative(SRC_ROOT, item)).join(' → ');
      problems.push(`Runtime import cycle: ${cycle}`);
      return;
    }
    if (complete.has(file)) {
      return;
    }
    active.add(file);
    for (const dependency of graph.get(file) || []) {
      visit(dependency, [...chain, file]);
    }
    active.delete(file);
    complete.add(file);
  }

  for (const file of graph.keys()) {
    visit(file, []);
  }
}

const problems: string[] = [];
const graph = new Map<string, string[]>();
for (const file of collectSourceFiles(SRC_ROOT)) {
  graph.set(file, await inspectSourceFile(file, problems));
}
findRuntimeCycles(graph, problems);

if (problems.length) {
  throw Error(problems.join('\n'));
}
console.log(
  `Architecture passed: ${graph.size} source files, no cross-layer imports or runtime import cycles.`,
);
