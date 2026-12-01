# AI Assistance Log

## CI pipeline assignment

- **Prompt:** "Add a pull-request CI workflow with linting and tests, demonstrate a failure followed by a passing fix, document it, and record AI assistance."
- **Assistance:** Added ESLint scripts/configuration for the backend and frontend, made the GitHub Actions workflow run on pull requests and assignment-branch pushes and require dependency installation, linting, backend tests, Prisma client generation, and a frontend production build, and documented the workflow and failure diagnosis in `README.md`.
- **Verification:** Clean installs, Prisma generation, backend lint and 35 backend tests, frontend lint, and frontend production build passed locally. GitHub Actions [run 19](https://github.com/Mrpandaman56/cs450-event-manager-starter/actions/runs/46691161258) failed at backend lint on an intentionally unused variable; after removing it, [run 20](https://github.com/Mrpandaman56/cs450-event-manager-starter/actions/runs/46691393404) passed both jobs.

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