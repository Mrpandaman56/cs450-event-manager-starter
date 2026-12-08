# AI Assistance Log

## Week 8 containerization workshop

- **Prompt:** "Do role D for me."
- **Assistance:** Updated the Docker runbook and pull request checklist in `README.md` for the Team V ports and expected service topology.
- **Verification:** Docker Compose built and started successfully. Prisma reported that the database was already in sync with the schema, and both gateway health checks (`localhost:4001` and the frontend proxy at `localhost:5174`) returned a successful response.


## Spring 2 help - Rayden Powell
- AI Assistance Log

- Sprint 2 event 50-event database seeding

- Prompt: "Implement Sprint 2 task of a 50-event seed script."

- Assistance: Created a 50-event seeding script (backend/prisma/seed.ts) to populate dynamic test events into PostgreSQL and updated README.md.

- Verification: Generated Prisma client types, executed npx tsx prisma/seed.ts inside backend/ to populate 50 events into the PostgreSQL container volume, and verified live UI event list rendering and capacity warning banners at http://localhost:5174.

- App.tsx syntax debugging and UI layout refinement

- Prompt: "Fix syntax errors in App.tsx and explain and fix the disabled button hover cursor."

- Assistance: Repaired broken string literals, missing closing JSX tags, and TypeScript errors around line 493 in App.tsx. Added explicit cursor: 'not-allowed' styling to full event buttons on hover to prevent the browser's blue loading cursor.

- Verification: Resolved all 13 issues in the VS Code Problems panel, verified error-free Vite compilation, and visually confirmed cursor behavior at http://localhost:5174.


# AI Development Log

## AWS EC2 Deployment & Troubleshooting
- Diagnosed and resolved `503` / startup issues on the AWS EC2 Docker Compose stack (`gateway`, `user`, `event`, `web`, `db`).
- Synced the PostgreSQL schema via Prisma (`prisma db push`) and ensured a 32+ character `JWT_SECRET` was configured in the runtime environment rather than hardcoded or committed in `.env`.
- Verified container health (`docker compose ps`, `docker compose logs`) and `/health` endpoints across services and the gateway.

## JWT Authentication & Authorization (F26A-54 & F26A-55)
- Reviewed JWT issuance (`createAuthToken` in `middleware/auth.ts`, called on `/auth/register` and `/auth/login` in `userService/app.ts`) using `HS256` with `sub`, `iss`, `aud`, `iat`, and `exp` (1-hour lifetime), alongside `scrypt` password hashing (`timingSafeEqual`), `400`/`401`/`409` status handling, and removal of legacy session cookies.
- Reviewed Bearer token transport (`Authorization: Bearer <token>`) and verification (`verifyAuthToken` / `requireAuth`) enforcing `401` on missing, malformed, tampered, or expired tokens and deriving `request.userId` from the verified token rather than request input.
- Reviewed event creator ownership checks and user/recipient scoping across `/events` and `/invitations`, plus unit/integration test coverage.

## Regression, Health & Documentation (F26A-70, F26A-72, F26A-71)
- Walked through regression test execution, release/environment health verification, and `README.md` updates documenting architecture, JWT transport, and route protection rules.