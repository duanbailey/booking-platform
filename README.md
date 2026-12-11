# Booking Platform

## What this is

The industry's shift to fully embracing AI-assisted software development took place at the one moment in my career when I was not working directly on code as an individual contributor. I'd made several small toy examples to experiment with the emerging technology, but hadn't kept up with the latest and greatest advances.

During my current job hunt it's become clear that this lack of experience was a gap, so to address it, here's a more substantial demo: a project that is still reasonably straightforward but has some interesting tradeoffs and functionality to consider.

## Methodology

This project is built using spec-driven development. I started by writing the bulk of the documents in the specs folder: an overview of what the project would be, requirements, user stories, the data model, etc. I also created a CLAUDE.md file to add rules to constrain the model. Then I let Claude at it, asking it to read the files in specs/ and build it. I wrote some of the base code to give it an idea of style, but it did end up rearranging a lot of that code as it went.

## Agentic utilities

I added a few agentic utilities (my catch-all term for hooks, skills and agents) to the project to learn more about them and demonstrate their use.

### Hooks

- `format-on-edit.js`: Formats code files after each edit: `dotnet format` for .cs files, ESLint and Prettier for the web app, and Prettier for the worker.
- `guard-specs.js`: Asks for my approval before Claude edits a file in specs/ or docs/adr/.

### Skills

- `ship-task`: Bundles the steps I repeat after implementing a change: running the relevant tests, committing, pushing to GitHub, waiting for the build to go green, ticking off the task in the tasks file, and merging to main.
- `test`: Quizzes me on the codebase's architecture and tradeoffs, five questions at a time, and keeps a private log of what I missed so later rounds focus on it.

### Agents

- `spec-checker`: A read-only reviewer that checks a branch's changes against the specs (business rules, API contract, UI wording, ADRs) and reports contradictions, missing tests and missing rule citations.

## Observations

- I spend much more time reading code than writing it. LLMs can produce a lot of code, but you need to confirm it. Partly I do that by paying close attention to the various tests, and partly by spot-checking critical new areas for correct functionality.

- LLMs will happily do the wrong thing, so verification is essential. Several times I noticed something unfamiliar and asked the agent why it had done that, only for it to essentially say "my bad, I'll remove that". There was also a point where it didn't build a frontend even though the requirements clearly mentioned several screens, so a robust definition of done is needed.

- Even with a spec and tests, it's useful to ask about gaps, and to use another model to do a code review pass. Several times these have surfaced issues.

- I did find that Claude, at least, is capable of noting missing requirements and prompting you for them. Whenever these decisions were big enough, I asked the agent to document them as ADRs (you'll see a dozen or so of them in the docs/adr/ folder).
