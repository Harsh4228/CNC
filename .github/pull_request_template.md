## What and why

<!-- What changes for the user or the system, and why. Link the issue / request. -->

## How it was verified

<!-- Commands run and their results; end-to-end checks (on a throwaway database) for tenancy, auth, uploads,
     sockets or operator-panel changes. Say what was NOT checked. -->

## Constitution checklist ([Definition of Done](../CONSTITUTION.md#definition-of-done))

- [ ] Company isolation holds (`db`, company-keyed caches, `emitTo*`, `tenantUploadDir`, `runInTenant`)
- [ ] Inputs validated with Zod; routes authenticated and permission-checked; ownership checked in the service
- [ ] New screens registered in permissions, `platform/features.ts`, router and sidebar
- [ ] Schema change has a reviewed, generated migration that is safe on existing data (or: no schema change)
- [ ] Multi-step writes in one transaction; important changes audited
- [ ] Shop rules respected (full input weight, scrap internal, overhead in ₹, kg / pcs inputs)
- [ ] UI has loading / empty / error states, one button per action, plain messages, works on tablet and phone
- [ ] No secrets, debug logs, dead code or new `any`
- [ ] API + web typecheck, lint, tests and build pass
- [ ] Documentation / `.env.example` updated
- [ ] Exceptions to a MUST rule (if any) approved by the owner and explained here
