// PreToolUse hook: file edits under specs/ or docs/adr/ need the user's approval.
// Specs and ADRs are the source of truth (CLAUDE.md), so Claude Code asks before any change.
// Reads the tool call as JSON on stdin; prints a permission decision for spec files only.
const path = require("path");

let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  let call;
  try {
    call = JSON.parse(input);
  } catch {
    return; // not a tool call we understand: let the normal flow decide
  }
  const toolInput = call.tool_input || {};
  const target = toolInput.file_path || toolInput.notebook_path;
  if (!target) return;

  const root = path.resolve(process.env.CLAUDE_PROJECT_DIR || call.cwd || process.cwd());
  const rel = path.relative(root, path.resolve(root, target)).split(path.sep).join("/");
  const guarded = /^(specs|docs\/adr)\//i.test(rel);
  if (!guarded) return;

  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "ask",
        permissionDecisionReason: `${rel} is a spec or ADR (source of truth): approve this change explicitly.`,
      },
    })
  );
});
