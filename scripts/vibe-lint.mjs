#!/usr/bin/env node
// Vibe lint (#2019): the CI part of docs/vibe-checks.md. Reads the user-facing strings and JSX text in src/
// with the TypeScript parser, so code, comments and identifiers never trip it, checks every source file
// for browser-exposed variables named like secrets, and checks styles (strings and CSS files) for 100vh. Exits 1 when it finds something.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { copyProblems, publicSecrets, styleProblems } from "./vibe-lint-rules.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
// Model prompts are written for the model, not shown to people.
const SKIP_COPY = [/\.test\.tsx?$/, /^src\/lib\/ai\//];

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : files(p);
    return /\.(ts|tsx|mjs|js|css)$/.test(e.name) ? [p] : [];
  });
}

function texts(sf) {
  const out = [];
  const visit = (node) => {
    // Imports name modules; tagged templates are SQL or CSS, not copy.
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTaggedTemplateExpression(node)) return;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node)
      || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      out.push({ text: node.text, pos: node.getStart(sf) });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

const problems = [];
for (const file of files(path.join(ROOT, "src"))) {
  const rel = path.relative(ROOT, file).split(path.sep).join("/");
  const source = readFileSync(file, "utf8");
  if (rel.endsWith(".css")) {
    source.split("\n").forEach((text, i) => styleProblems(text).forEach((msg) => problems.push({ rel, line: i + 1, msg })));
    continue;
  }
  for (const name of publicSecrets(source)) {
    const line = source.slice(0, source.indexOf(name)).split("\n").length;
    problems.push({ rel, line, msg: `${name} is compiled into browser code but is named like a secret` });
  }
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const skipCopy = SKIP_COPY.some((re) => re.test(rel));
  for (const { text, pos } of texts(sf)) {
    for (const msg of [...(skipCopy ? [] : copyProblems(text)), ...styleProblems(text)]) {
      problems.push({ rel, line: sf.getLineAndCharacterOfPosition(pos).line + 1, msg });
    }
  }
}

for (const p of problems) {
  console.log(process.env.GITHUB_ACTIONS ? `::error file=${p.rel},line=${p.line}::${p.msg}` : `${p.rel}:${p.line}  ${p.msg}`);
}
console.log(problems.length ? `\n${problems.length} vibe check problem(s). See docs/vibe-checks.md.` : "Vibe lint: clean.");
process.exit(problems.length ? 1 : 0);
