// PostToolUse hook: format a file Claude just edited or wrote.
//   *.cs                  -> dotnet format whitespace (folder mode: fast, uses .editorconfig; no analyzers)
//   web/**/*.ts(x)        -> eslint --fix, then prettier --write
//   worker/**/*.ts        -> prettier --write (worker has no ESLint)
// Problems the tools can't fix (lint errors, syntax errors) exit 2, which sends them back to Claude.
const path = require("path");
const fs = require("fs");
const { spawnSync } = require("child_process");

let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  let call;
  try {
    call = JSON.parse(input);
  } catch {
    return;
  }
  const target = (call.tool_input || {}).file_path;
  if (!target) return;

  const root = path.resolve(process.env.CLAUDE_PROJECT_DIR || call.cwd || process.cwd());
  const abs = path.resolve(root, target);
  const rel = path.relative(root, abs).split(path.sep).join("/");
  if (rel.startsWith("../") || path.isAbsolute(rel) || !fs.existsSync(abs)) return;

  const problems = [];
  const run = (label, cmd, args, cwd) => {
    const r = spawnSync(cmd, args, { cwd, encoding: "utf8", timeout: 50000 });
    if (r.error) problems.push(`${label} could not run: ${r.error.message}`);
    else if (r.status !== 0) problems.push(`${label} failed for ${rel}:\n${(r.stdout || "") + (r.stderr || "")}`.trim());
  };

  if (/\.cs$/i.test(rel)) {
    run("dotnet format", "dotnet", ["format", "whitespace", "--folder", "--include", rel], root);
  } else if (/\.(ts|tsx|mts|cts)$/i.test(rel)) {
    const app = rel.split("/")[0];
    if (app !== "web" && app !== "worker") return;
    const appDir = path.join(root, app);
    const inApp = path.relative(appDir, abs);
    const bin = (pkg, file) => path.join(appDir, "node_modules", pkg, "bin", file);
    if (app === "web") {
      run("eslint", process.execPath, [bin("eslint", "eslint.js"), "--fix", "--no-warn-ignored", inApp], appDir);
    }
    run("prettier", process.execPath, [bin("prettier", "prettier.cjs"), "--write", "--log-level", "warn", inApp], appDir);
  } else {
    return;
  }

  if (problems.length) {
    process.stderr.write(problems.join("\n\n") + "\n");
    process.exit(2);
  }
});
