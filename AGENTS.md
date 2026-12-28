# VoltOps Backend — Agent Engineering Guidelines

## Git Commit & PR Standard

> **GIT COMMIT RULE:** Never lump an entire task into 1 big commit. Commit heavily and atomically after every small, logical micro-step (each doc, schema update, constant, service helper, controller handler, route, and test file). Aim for 30–40 meaningful, clean atomic commits per feature branch (never empty dummy commits—every commit must contain a real incremental change). Always merge PRs with `gh pr merge --merge --delete-branch` (never `--squash`) so full commit history is preserved on `main`.
