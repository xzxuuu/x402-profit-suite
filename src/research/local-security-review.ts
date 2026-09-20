import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, opendirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

/** Hard bounds for a local, source-only review. No network or subprocess is used. */
export const LOCAL_REVIEW_LIMITS = Object.freeze({
  files: 200,
  fileBytes: 128 * 1024,
  totalBytes: 1024 * 1024,
  entries: 2048,
  directories: 512,
  depth: 32,
});

export interface LocalSourceFile {
  /** A repository-relative path; absolute paths and parent traversal are rejected. */
  path: string;
  content: string;
}

export type LocalSecurityRuleId =
  | "BH-LOCAL-SEC-001-DYNAMIC-CODE"
  | "BH-LOCAL-SEC-002-SHELL-EXEC"
  | "BH-LOCAL-SEC-003-DOM-HTML-SINK";

export interface LocalSecurityFinding {
  ruleId: LocalSecurityRuleId;
  severity: "high" | "medium";
  confidence: "high";
  title: string;
  /** Evidence deliberately contains location and digest only, never source excerpts. */
  evidence: {
    file: string;
    line: number;
    column: number;
    sourceSha256: string;
  };
  heuristic: true;
  proofOfExploitability: false;
}

export interface LocalSecurityReview {
  schemaVersion: "local-security-review-v1";
  scope: "supplied-local-typescript" | "repository-src-typescript-only";
  filesAnalyzed: number;
  totalBytes: number;
  findings: LocalSecurityFinding[];
  limitations: string[];
}

const LIMITATIONS = [
  "Static AST heuristics only; findings are not proof of exploitability or a security audit.",
  "No network, target access, subprocess, wallet, external submission, or messaging is performed.",
  "Only TypeScript/TSX syntax in the supplied local files is reviewed; data flow and runtime behavior are not established.",
];

const CHILD_PROCESS_APIS = new Set([
  "exec", "execSync", "execFile", "execFileSync", "spawn", "spawnSync",
]);
const ALWAYS_SHELL_APIS = new Set(["exec", "execSync"]);
const HTML_SINK_PROPERTIES = new Set(["innerHTML", "outerHTML"]);

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function normalizeSuppliedPath(rawPath: string): string {
  if (typeof rawPath !== "string" || rawPath.length === 0 || rawPath.length > 500 || /[\u0000-\u001f]/.test(rawPath)) {
    throw new Error("source path is invalid");
  }
  const normalized = rawPath.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) throw new Error("source path must be relative");
  const segments = normalized.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) throw new Error("source path traversal is not allowed");
  if (!/\.tsx?$/.test(normalized)) throw new Error("only .ts and .tsx source files are supported");
  return normalized;
}

function validateAndSortFiles(files: readonly LocalSourceFile[]): { files: LocalSourceFile[]; totalBytes: number } {
  if (!Array.isArray(files)) throw new Error("source files must be an array");
  if (files.length > LOCAL_REVIEW_LIMITS.files) throw new Error(`source file count exceeds limit of ${LOCAL_REVIEW_LIMITS.files}`);
  const normalized = files.map((file) => {
    if (!file || typeof file !== "object" || typeof file.content !== "string") throw new Error("source file is invalid");
    const filePath = normalizeSuppliedPath(file.path);
    const bytes = Buffer.byteLength(file.content, "utf8");
    if (bytes > LOCAL_REVIEW_LIMITS.fileBytes) throw new Error(`source file exceeds per-file byte limit: ${filePath}`);
    return { path: filePath, content: file.content, bytes };
  }).sort((a, b) => a.path.localeCompare(b.path));

  for (let index = 1; index < normalized.length; index++) {
    if (normalized[index - 1]!.path === normalized[index]!.path) throw new Error(`duplicate source path: ${normalized[index]!.path}`);
  }
  const totalBytes = normalized.reduce((sum, file) => sum + file.bytes, 0);
  if (totalBytes > LOCAL_REVIEW_LIMITS.totalBytes) throw new Error(`total source bytes exceed limit of ${LOCAL_REVIEW_LIMITS.totalBytes}`);
  return { files: normalized.map(({ path: filePath, content }) => ({ path: filePath, content })), totalBytes };
}

function moduleNameIsChildProcess(value: ts.Expression): boolean {
  return ts.isStringLiteral(value) && (value.text === "node:child_process" || value.text === "child_process");
}

function propertyName(node: ts.PropertyName | undefined): string | undefined {
  if (!node) return undefined;
  if (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node)) return node.text;
  return undefined;
}

function childProcessBindings(source: ts.SourceFile): { functions: Set<string>; namespaces: Set<string> } {
  const functions = new Set<string>();
  const namespaces = new Set<string>();

  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && statement.importClause && ts.isStringLiteral(statement.moduleSpecifier) &&
      (statement.moduleSpecifier.text === "node:child_process" || statement.moduleSpecifier.text === "child_process")) {
      const bindings = statement.importClause.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          const imported = element.propertyName?.text ?? element.name.text;
          if (CHILD_PROCESS_APIS.has(imported)) functions.add(element.name.text);
        }
      }
    }

    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      const initializer = declaration.initializer;
      if (initializer && ts.isCallExpression(initializer) && ts.isIdentifier(initializer.expression) && initializer.expression.text === "require" && initializer.arguments.length === 1 && moduleNameIsChildProcess(initializer.arguments[0]!)) {
        if (ts.isIdentifier(declaration.name)) namespaces.add(declaration.name.text);
        if (ts.isObjectBindingPattern(declaration.name)) {
          for (const element of declaration.name.elements) {
            const imported = propertyName(element.propertyName) ?? (ts.isIdentifier(element.name) ? element.name.text : undefined);
            if (imported && CHILD_PROCESS_APIS.has(imported) && ts.isIdentifier(element.name)) functions.add(element.name.text);
          }
        }
      }
      if (initializer && ts.isPropertyAccessExpression(initializer) && CHILD_PROCESS_APIS.has(initializer.name.text) &&
        ts.isCallExpression(initializer.expression) && ts.isIdentifier(initializer.expression.expression) &&
        initializer.expression.expression.text === "require" && initializer.expression.arguments.length === 1 &&
        moduleNameIsChildProcess(initializer.expression.arguments[0]!) && ts.isIdentifier(declaration.name)) {
        functions.add(declaration.name.text);
      }
    }
  }
  return { functions, namespaces };
}

function callApiName(expression: ts.Expression, bindings: { functions: Set<string>; namespaces: Set<string> }): string | undefined {
  if (ts.isIdentifier(expression) && bindings.functions.has(expression.text)) return expression.text;
  if (!ts.isPropertyAccessExpression(expression) || !CHILD_PROCESS_APIS.has(expression.name.text)) return undefined;
  if (ts.isIdentifier(expression.expression) && bindings.namespaces.has(expression.expression.text)) return expression.name.text;
  if (ts.isCallExpression(expression.expression) && ts.isIdentifier(expression.expression.expression) &&
    expression.expression.expression.text === "require" && expression.expression.arguments.length === 1 &&
    moduleNameIsChildProcess(expression.expression.arguments[0]!)) return expression.name.text;
  return undefined;
}

function hasLiteralShellTrue(call: ts.CallExpression): boolean {
  return call.arguments.slice(1).some((argument) => {
    if (!ts.isObjectLiteralExpression(argument)) return false;
    return argument.properties.some((property) => ts.isPropertyAssignment(property) && propertyName(property.name) === "shell" &&
      property.initializer.kind === ts.SyntaxKind.TrueKeyword);
  });
}

function propertyAccessName(expression: ts.Expression, name: string): boolean {
  return ts.isPropertyAccessExpression(expression) && expression.name.text === name;
}

function assignmentLike(node: ts.BinaryExpression): boolean {
  return node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
}

function isDirectEvalCall(expression: ts.Expression): boolean {
  if (ts.isIdentifier(expression) && expression.text === "eval") return true;
  return ts.isPropertyAccessExpression(expression) && expression.name.text === "eval" &&
    ts.isIdentifier(expression.expression) && ["globalThis", "window"].includes(expression.expression.text);
}

/** Analyze already-local source text. This is a deterministic AST heuristic, not an exploitability test. */
export function reviewLocalTypeScript(files: readonly LocalSourceFile[]): LocalSecurityReview {
  const validated = validateAndSortFiles(files);
  const findings: LocalSecurityFinding[] = [];

  for (const file of validated.files) {
    const digest = sha256(file.content);
    const scriptKind = file.path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const source = ts.createSourceFile(file.path, file.content, ts.ScriptTarget.Latest, true, scriptKind);
    const bindings = childProcessBindings(source);

    const addFinding = (node: ts.Node, ruleId: LocalSecurityRuleId, severity: "high" | "medium", title: string) => {
      const position = source.getLineAndCharacterOfPosition(node.getStart(source));
      findings.push({
        ruleId,
        severity,
        confidence: "high",
        title,
        evidence: { file: file.path, line: position.line + 1, column: position.character + 1, sourceSha256: digest },
        heuristic: true,
        proofOfExploitability: false,
      });
    };

    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && isDirectEvalCall(node.expression)) {
        addFinding(node, "BH-LOCAL-SEC-001-DYNAMIC-CODE", "high", "Direct eval call executes source text dynamically.");
      } else if ((ts.isCallExpression(node) || ts.isNewExpression(node)) &&
        ((ts.isIdentifier(node.expression) && node.expression.text === "Function") ||
          (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "Function" &&
            ts.isIdentifier(node.expression.expression) && ["globalThis", "window"].includes(node.expression.expression.text)))) {
        addFinding(node, "BH-LOCAL-SEC-001-DYNAMIC-CODE", "high", "Function constructor dynamically compiles source text.");
      } else if (ts.isCallExpression(node)) {
        const api = callApiName(node.expression, bindings);
        if (api && (ALWAYS_SHELL_APIS.has(api) || hasLiteralShellTrue(node))) {
          addFinding(node, "BH-LOCAL-SEC-002-SHELL-EXEC", "high", "Child-process API invokes a shell or explicitly enables shell mode.");
        }
        if (propertyAccessName(node.expression, "insertAdjacentHTML") || propertyAccessName(node.expression, "createContextualFragment") ||
          (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "write" &&
            ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "document")) {
          addFinding(node, "BH-LOCAL-SEC-003-DOM-HTML-SINK", "medium", "DOM API accepts an HTML string or parses markup.");
        }
      } else if (ts.isBinaryExpression(node) && assignmentLike(node) && propertyAccessName(node.left, "innerHTML")) {
        addFinding(node, "BH-LOCAL-SEC-003-DOM-HTML-SINK", "medium", "Assignment writes markup to innerHTML.");
      } else if (ts.isBinaryExpression(node) && assignmentLike(node) && propertyAccessName(node.left, "outerHTML")) {
        addFinding(node, "BH-LOCAL-SEC-003-DOM-HTML-SINK", "medium", "Assignment writes markup to outerHTML.");
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  findings.sort((a, b) => a.evidence.file.localeCompare(b.evidence.file) || a.evidence.line - b.evidence.line ||
    a.evidence.column - b.evidence.column || a.ruleId.localeCompare(b.ruleId));
  return {
    schemaVersion: "local-security-review-v1",
    scope: "supplied-local-typescript",
    filesAnalyzed: validated.files.length,
    totalBytes: validated.totalBytes,
    findings,
    limitations: [...LIMITATIONS],
  };
}

function collectCurrentSourceFiles(directory: string, state: { files: LocalSourceFile[]; totalBytes: number; entries: number; directories: number }, relativeDirectory = "", depth = 0): void {
  if (depth > LOCAL_REVIEW_LIMITS.depth) throw new Error(`repository src exceeds directory depth limit of ${LOCAL_REVIEW_LIMITS.depth}`);
  state.directories += 1;
  if (state.directories > LOCAL_REVIEW_LIMITS.directories) throw new Error(`repository src exceeds directory limit of ${LOCAL_REVIEW_LIMITS.directories}`);
  const listing = opendirSync(directory);
  try {
    let entry;
    while ((entry = listing.readSync()) !== null) {
      state.entries += 1;
      if (state.entries > LOCAL_REVIEW_LIMITS.entries) throw new Error(`repository src exceeds entry limit of ${LOCAL_REVIEW_LIMITS.entries}`);
      const relative = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        // Re-check the directory entry before descending. Symlinks are never intentionally followed.
        const current = lstatSync(absolute);
        if (current.isDirectory() && !current.isSymbolicLink()) collectCurrentSourceFiles(absolute, state, relative, depth + 1);
      } else if (entry.isFile() && /\.tsx?$/.test(entry.name)) {
        const before = lstatSync(absolute);
        if (!before.isFile() || before.isSymbolicLink()) continue;
        if (before.size > LOCAL_REVIEW_LIMITS.fileBytes) throw new Error(`repository source file exceeds per-file byte limit: src/${relative}`);
        if (state.totalBytes + before.size > LOCAL_REVIEW_LIMITS.totalBytes) throw new Error(`repository src exceeds total byte limit of ${LOCAL_REVIEW_LIMITS.totalBytes}`);
        const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
        const descriptor = openSync(absolute, flags);
        let content: string;
        try {
          const opened = fstatSync(descriptor);
          if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) throw new Error(`repository source file changed while opening: src/${relative}`);
          content = readFileSync(descriptor, "utf8");
        } finally {
          closeSync(descriptor);
        }
        const actualBytes = Buffer.byteLength(content, "utf8");
        if (actualBytes > LOCAL_REVIEW_LIMITS.fileBytes || state.totalBytes + actualBytes > LOCAL_REVIEW_LIMITS.totalBytes) {
          throw new Error(`repository src changed while reading and exceeds a byte limit: src/${relative}`);
        }
        state.totalBytes += actualBytes;
        state.files.push({ path: `src/${relative}`, content });
        if (state.files.length > LOCAL_REVIEW_LIMITS.files) throw new Error(`repository src exceeds file limit of ${LOCAL_REVIEW_LIMITS.files}`);
      }
      // Symlinks and non-regular entries are intentionally ignored.
    }
  } finally {
    listing.closeSync();
  }
}

/** Review only regular .ts/.tsx files below this checkout's `src/`; never follows symlinks. */
export function reviewCurrentRepositorySource(): LocalSecurityReview {
  const repository = realpathSync(process.cwd());
  const sourceRoot = path.join(repository, "src");
  if (realpathSync(sourceRoot) !== sourceRoot) throw new Error("repository src directory must not be a symlink");
  const state: { files: LocalSourceFile[]; totalBytes: number; entries: number; directories: number } = { files: [], totalBytes: 0, entries: 0, directories: 0 };
  collectCurrentSourceFiles(sourceRoot, state);
  const review = reviewLocalTypeScript(state.files);
  return { ...review, scope: "repository-src-typescript-only" };
}
