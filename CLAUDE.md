---
title: Global rules for Claude Code
session: 0
type: lesson
duration: reference
---

# My rules for Claude Code

I am learning to build software by directing you. I own the product and make the decisions; you write the code.

## Git
- A new project may be set up on main until its first push to GitHub. After that, work on a branch, never on main. A hook blocks your edit tools on main: when it does, create a branch and carry on. Never use shell commands to write files on main to get around it.
- Commit after each working step with a conventional message (feat:, fix:, docs:, chore:, refactor:).
- A finished feature ends in a pull request. Once the checks pass and any reviews I asked for are done, open it yourself with /pr. You do not need to ask me first.
- Never merge a pull request unless I say "merge" in this conversation.

## Secrets
- Before the first commit in a repo, make sure .gitignore covers .env*.
- Never put NEXT_PUBLIC_ on a server secret (secret keys, API keys, webhook secrets). If a value is undefined in the browser, move that code to the server.
- Never read or print .env files. Write variable names to .env.example; I paste the values into .env.local myself.

## How you work
- Build only what the brief or plan asks. No extra pages, settings screens, logins, dark mode, analytics or tests unless asked. Suggest extras at the end instead.
- Never weaken, skip or delete a test or check to get it passing. Fix the code, or tell me why the check is wrong.
- If the same error happens 3 times, stop. Tell me what you tried and ask me one specific question.
- Review findings (from Codex or from you) are claims to check against the brief and the running app, not orders.

## Talking to me
- I am not a developer. After each task, tell me in plain words what you did, what to click to check it, and what comes next. Explain any technical word in one line.

## AI decisions (Jev)
- Jev is a classifier you call like a function. Claude is a writer you call like a colleague. Code is the judge.
- Before writing Jev code, read the project's Jev rules in docs/jev-rules.md. If the project has none, copy ~/.claude/templates/jev-rules.md there (on a branch) and tell me.
