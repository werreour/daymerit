import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const SRC_ROOT = path.resolve('src');
const ROUTES_FILE = path.join(SRC_ROOT, 'server/routes.ts');
const ALLOWED_LAYERS: Readonly<Record<string, readonly string[]>> = {
  client: ['client', 'shared', 'sw/browser'],
  server: ['server', 'shared'],
  shared: ['shared'],
  'sw/browser': ['sw/browser', 'sw/shared', 'shared'],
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
  if (parts[0] === 'sw') {
    return `sw/${parts[1]}`;
  }
  return parts[0] || '';
}

function isCatalogFile(file: string): boolean {
  return (
    file.includes('/client/i18n/') ||
    file.endsWith('/bot/language.ts') ||
    file.endsWith('/email-copy.ts')
  );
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
  if (!specifier.startsWith('.')) {
    return;
  }
  const resolved = path.resolve(path.dirname(file), specifier.replace(/\.js$/, '.ts'));
  const target = existsSync(resolved) ? resolved : `${resolved}x`;
  if (!existsSync(target)) {
    problems.push(`${path.relative(SRC_ROOT, file)}: missing ${specifier}`);
    return;
  }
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
  source: ts.SourceFile,
  file: string,
  dependencies: string[],
  problems: string[],
): void {
  if (
    ts.isNewExpression(node) &&
    node.expression.getText(source) === 'Hono' &&
    layerOf(file) === 'server' &&
    file !== ROUTES_FILE
  ) {
    problems.push(`${path.relative(SRC_ROOT, file)}: declare HTTP routes only in server/routes.ts`);
  }
  if (ts.isIdentifier(node) && /\p{Script=Cyrillic}/u.test(node.text)) {
    problems.push(`${path.relative(SRC_ROOT, file)}: keep identifiers in English`);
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
  ts.forEachChild(node, (child) => inspectNode(child, source, file, dependencies, problems));
}

function inspectSourceFile(file: string, problems: string[]): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  if (!isCatalogFile(file) && /\p{Script=Cyrillic}/u.test(source.text)) {
    problems.push(
      `${path.relative(SRC_ROOT, file)}: keep internal messages and comments in English`,
    );
  }
  const dependencies: string[] = [];
  inspectNode(source, source, file, dependencies, problems);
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
  graph.set(file, inspectSourceFile(file, problems));
}
findRuntimeCycles(graph, problems);

if (problems.length) {
  throw Error(problems.join('\n'));
}
console.log(
  `Architecture passed: ${graph.size} source files, no cross-layer imports or runtime import cycles.`,
);
