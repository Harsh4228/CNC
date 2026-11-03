# Operator panel

The operator panel uses the implementation from `origin/main` at `fd6b55d`.
Its Jobs page, task execution, material, quality, issues, layout, and supporting
shop-floor components are restored together so their controls remain compatible.

Entry points:

- `/shopfloor`: Jobs, with search, QR scanning, Take a job, and Done today.
- `/shopfloor/task/:id`: main's task-execution interface.
- `/shopfloor/material`, `/shopfloor/quality`, `/shopfloor/issues`: operator tools.

The main version intentionally replaces the branch-specific operator layout
and task controls. The additional operator report route is retained, but is not
added to main's four-item bottom navigation. Unused branch-specific components
are retained rather than deleting prior work.

Administrative dashboards, shared UI components, and the global table refactor
are not rolled back. In particular, daily production and machine downtime report
pages retain their shared-table improvements.
