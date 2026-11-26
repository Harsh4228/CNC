-- The login <-> employee link is kept on both rows: users.employee_id and employees.user_id (the operator tablet
-- signs in through employees.user_id). Admin -> User Management used to write only users.employee_id, so an
-- employee linked there had no login on the HR screen and could not sign in on the tablet. Repair both directions.

-- 1. An employee a login points to gets that login
UPDATE "employees" e
SET "user_id" = u."id"
FROM "users" u
WHERE u."employee_id" = e."id"
  AND e."user_id" IS DISTINCT FROM u."id";
--> statement-breakpoint

-- 2. An employee still pointing to a login that was moved to someone else (or deleted) loses it
UPDATE "employees" e
SET "user_id" = NULL
WHERE e."user_id" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "users" u WHERE u."id" = e."user_id" AND u."employee_id" = e."id"
  );
