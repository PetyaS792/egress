# Egress / EvacSim

Egress is a browser-based evacuation simulator for schools and other buildings. Upload or draw a floor plan, assign people to rooms, choose a disaster (fire, earthquake, flood, or gas leak), and run an agent-based simulation that shows how people evacuate in real time.

The project is designed to answer a practical question that ordinary drills do not: how long does evacuation actually take, where do the bottlenecks form, and what should be changed to improve safety. Every run produces a total evacuation time, congestion hotspots, exit load, room-by-room details, and plain-language recommendations.

The simulation runs in the browser. User accounts and AI plan reading use the `api/` service; accounts use persistent SQLite locally by default or PostgreSQL when `DATABASE_URL` is configured.

## What this project includes

- 2D floor-plan editor with drawing tools, room population, stairs, exits, and automatic room detection workflows
- user-defined exit names, shown consistently in simulation results and exported reports
- multi-floor editor with automatic floor alignment when possible, a direct 2D stair-correction action when movement cannot improve the match, a lower-floor stair overlay, partial-link warnings, and undo that also restores the hazard origin
- scenario setup for multiple disaster types with distinct mechanics; earthquakes include distance presets and custom magnitude/depth with map-selected building and epicenter
- earthquake intensity is an approximate training index, not an official seismic forecast or structural safety assessment; address lookup and map tiles use OpenStreetMap services
- live evacuation simulation in 2D and 3D
- results dashboard with total time, heatmap, room breakdown, recommendations, and comparisons only for identical plans and simulation inputs
- Monte Carlo analysis for running many simulations with different seeds
- optional AI-assisted plan interpretation via the `api/` service
- email/password accounts with persistent, HttpOnly cookie sessions and a user profile
- project import/export as JSON and local autosave with automatic plan-image optimization

## Quick start

Requirements: Node.js 20+

```bash
npm install
npm run dev
```

In a second terminal, start the API:

```bash
npm run api
```

Then open the local Vite URL in the browser. Local registration and login use a persistent SQLite database by default; no database credentials are required. If the repository is linked to Neon, `npm run api` also loads the root `.env` created by Neon and uses its `DATABASE_URL` for PostgreSQL auth. The first run loads a demo school with a preconfigured building layout and population.

Production build:

```bash
npm run build
npm run preview
```

## Optional AI plan analysis

If you want to use the AI-assisted drawing workflow, create the environment file for the server:

```bash
cp api/.env.example api/.env
```

Set either provider in `api/.env`:

- Anthropic: set `ANTHROPIC_API_KEY`.
- Gemini: set `GEMINI_API_KEY` (or set `AI_PROVIDER=gemini` explicitly). The default model is `gemini-3.5-flash-lite`; override it with `GEMINI_MODEL` if needed.

The key stays on the API server; do not put it in frontend code or in a `VITE_*` variable, because Vite embeds those values in the browser bundle. `api/.env` is ignored by Git. For deployment, configure the key as a secret on the `api` service instead of committing it.

Run the frontend and API in separate terminals:

```bash
npm run dev
```

```bash
npm run api
```

Open the frontend at the localhost origin allowed by `api/.env` (normally `http://localhost:5173`). Restart `npm run api` after changing the key or model. Provider quota or temporary availability errors (HTTP 429/503) must be resolved at the provider or retried later; restarting does not increase quota.

## Authentication

Local development uses `api/data/egress.sqlite` when `DATABASE_URL` is unset. When linked to Neon, the root `.env` supplies `DATABASE_URL`; the local API loads it alongside `api/.env` and automatically creates the auth tables on first use. Both files are ignored by Git. Run `npm run dev` and `npm run api` in separate terminals.

For production, use PostgreSQL 13+ and set `DATABASE_URL` and `AUTH_ALLOWED_ORIGINS` as API service environment variables. The API creates its tables automatically. If the frontend and API are deployed separately, set the frontend's `VITE_API_URL` to the API's HTTPS origin. Vercel deployments also need `DATABASE_URL`; local SQLite is intentionally disabled in production because serverless filesystems are not persistent. Never expose `DATABASE_URL` as a `VITE_*` variable, and use TLS for PostgreSQL connections when required by the database provider.

Passwords are hashed with scrypt. Session tokens are random, stored only as SHA-256 hashes in the database, and sent in `HttpOnly`, `SameSite=Lax` cookies (`Secure` in production). The simulator and AI analysis endpoint require a valid session; the landing page and health check remain public. The app does not store authentication tokens in browser storage.

## Project structure

```text
src/        React app and browser-side simulation logic
api/        Vercel serverless endpoint handlers only
server/     local API server, shared backend modules, and API tests
public/     static assets
README.md   project overview and onboarding
vercel.json deployment and serverless route configuration
```

## Deployment

The repository includes Vercel routing and build configuration in `vercel.json`. Configure production database, origin, and AI credentials as server-side environment variables as described above; never expose them through frontend `VITE_*` variables.

## Stack

- React + TypeScript + Vite
- Canvas-based 2D editor
- Three.js via `@react-three/fiber` for the 3D viewer
- Zustand for state management
- Tailwind CSS for styling
- Optional AI backend in `api/` using Anthropic or Gemini