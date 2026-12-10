---
name: test
description: Quiz the user with five questions on the booking platform's code and ADRs (src/, web/src, worker/src, docs/adr) and mark the answers. Use when the user types /test.
disable-model-invocation: true
---

# Quiz the user

Check the user's understanding of the booking platform. Ask about architecture, tradeoffs and how things work: why a design was chosen over the alternatives, what would break without it, and how a piece behaves end to end.

## Scope

Draw questions from:

- `src/BookingPlatform.Api` (the C# API)
- `web/src` (the React app)
- `worker/src` (the Node notification worker)
- `docs/adr` (the decisions and the alternatives they rejected)

Skip generated and dependency folders (`node_modules`, `bin`, `obj`, `dist`, `coverage`).

## Before asking

1. Read `test-results.md` in this skill's folder if it exists; on the first run it won't. Don't repeat a question from it. Favour topics marked "partly" or "missed", but don't spend more than two of the five questions on them.
2. Choose five topics spread across the API, the web app and the worker.
3. Before asking each question, read the file or ADR it is based on. Each expected answer must come from what the code or ADR says, not from general knowledge.

## Asking

- Ask one question at a time and wait for the answer.
- Mark each answer as right, partly or missed. Say what was correct, then correct what wasn't and explain why, linking the file or ADR (with line numbers where it helps).
- If the user mixes up which part of the system does something (e.g. API versus worker), point it out.
- Then ask the next question, and number each one (1-5).

## After the fifth answer

1. Show a summary table (number, topic, result), then name the strong areas and the files or ADRs worth reviewing.
2. Append a section to `test-results.md` in this skill's folder, creating the file if it's missing. The file is gitignored, so it stays private. Use this format:

   ```markdown
   ## YYYY-MM-DD

   | # | Topic | Question (one line) | Result | Review |
   |---|---|---|---|---|
   | 1 | Outbox | What does the outbox solve vs. publishing to SQS directly? | missed | docs/adr/0008-outbox-relay-in-api.md |
   ```

3. Stop. Don't start another round unless the user asks.
