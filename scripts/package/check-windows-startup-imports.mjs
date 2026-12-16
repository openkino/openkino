// Read-only check against the bundled Windows main process.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';

const entry = resolve(process.argv[2]);
const visited = new Set();
let relativeImports = 0;

function scan(file) {
  if (visited.has(file)) return;
  visited.add(file);
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);

  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      (node.expression.getText(source) === 'require' || node.expression.kind === ts.SyntaxKind.ImportKeyword)
    ) {
      const argument = node.arguments[0];
      if (argument && ts.isStringLiteral(argument) && argument.text.startsWith('.')) {
        const target = resolve(dirname(file), argument.text);
        const present = existsSync(target);
        console.log(`${file} -> ${argument.text}: ${present ? 'OK' : 'MISSING'}`);
        relativeImports++;
        assert(present, `Missing bundled relative import: ${target}`);
        if (/\.[cm]?js$/.test(target)) scan(target);
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(source);
}

scan(entry);
console.log(`PASS: ${visited.size} bundled files, ${relativeImports} relative require/import paths; all exist.`);
