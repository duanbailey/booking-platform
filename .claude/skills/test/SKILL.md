---
name: test
description: Quiz the user about the codebase under the root folder to ascertain their understanding.
disable-model-invocation: true
---

# Quiz the user

Ask the user technical questions about the code under src/, web/ and worker/. Ask questions about software architecture, tradeoffs, and for explanations about how something works.

Ask five questions and evaluate the answers, then stop.

Note the results of the test in a test-results.md file stored in this skill's folder.
This skill should make use of test-results.md for additional context when posing questions.