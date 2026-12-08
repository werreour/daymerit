import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = path.resolve('src');
function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? sources(file) : file.endsWith('.ts') ? [file] : [];
  });
}
const allowed: Record<string, readonly string[]> = {
  client: ['client', 'shared'],
  server: ['server', 'shared'],
  shared: ['shared'],
  sw: ['sw', 'shared'],
};
const layer = (file: string) => path.relative(root, file).split(path.sep)[0] || '';
const graph = new Map<string, string[]>();
const problems: string[] = [];
for (const file of sources(root)) {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const dependencies: string[] = [];
  function dependency(specifier: string, typeOnly: boolean) {
    if (!specifier.startsWith('.')) return;
    const target = path.resolve(path.dirname(file), specifier.replace(/\.js$/, '.ts'));
    if (!existsSync(target)) {
      problems.push(`${path.relative(root, file)}: missing ${specifier}`);
      return;
    }
    if (!allowed[layer(file)]?.includes(layer(target)))
      problems.push(`${path.relative(root, file)} cannot import ${path.relative(root, target)}`);
    if (!typeOnly) dependencies.push(target);
  }
  function walkNode(node: ts.Node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const names = clause?.namedBindings;
      const typeOnly =
        !!clause?.isTypeOnly ||
        (!!names &&
          ts.isNamedImports(names) &&
          !clause?.name &&
          names.elements.length > 0 &&
          names.elements.every((name) => name.isTypeOnly));
      dependency(node.moduleSpecifier.text, typeOnly);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      dependency(node.moduleSpecifier.text, node.isTypeOnly);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const argument = node.arguments[0];
      if (argument && ts.isStringLiteral(argument)) dependency(argument.text, false);
    }
    ts.forEachChild(node, walkNode);
  }
  walkNode(source);
  graph.set(file, dependencies);
}
const complete = new Set<string>(),
  active = new Set<string>();
function visit(file: string, chain: string[]) {
  if (active.has(file)) {
    problems.push(
      'Runtime import cycle: ' +
        [...chain, file].map((item) => path.relative(root, item)).join(' → '),
    );
    return;
  }
  if (complete.has(file)) return;
  active.add(file);
  for (const dependency of graph.get(file) || []) visit(dependency, [...chain, file]);
  active.delete(file);
  complete.add(file);
}
for (const file of graph.keys()) visit(file, []);
if (problems.length) throw Error(problems.join('\n'));
console.log(
  `Architecture passed: ${graph.size} source files, no cross-layer imports or runtime import cycles.`,
);
