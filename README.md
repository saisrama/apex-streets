# Apex Streets

Draw an F1 street circuit on a real map. Get length, corners, straights, elevation, a lap-time
estimate, a feasibility check (including pit lane, start grid and paddock), a score out of 100,
then drive it in Street View.

> Plausibility estimate, not an engineering or regulatory assessment.

The full build specification is in [APEX_STREETS_BUILD_SPEC.md](APEX_STREETS_BUILD_SPEC.md).

## Layout

```
apps/web            Next.js (App Router) + Tailwind UI, API routes (Overpass proxy, elevation, circuits)
packages/engine     pure TypeScript analysis engine (geometry, physics, feasibility, pit, score)
packages/shared     types, zod schemas, config.ts (every threshold, with provenance tags)
packages/osm        Overpass queries, parsing, undirected road graph + A* router
calibration         real-circuit reference data, calibration runner, NOTES.md
```

The engine imports nothing from the browser or network. It runs in a Web Worker (Comlink), so
analysis updates live while you draw.

## Run locally

```bash
pnpm install
pnpm dev          # http://localhost:3000
pnpm test         # Vitest: engine golden tests, router, share links
pnpm typecheck
pnpm lint
pnpm calibrate    # real-circuit calibration (needs Overpass; results cached in calibration/.cache)
pnpm e2e          # Playwright smoke test
```

## Environment

All keys are optional. Without them, the app still runs on free OpenStreetMap services.

| Variable | Used for | Without it |
|---|---|---|
| `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY` | Google map, Street View drive-through | Leaflet + OSM tiles; drive mode is map-only |
| `NEXT_PUBLIC_GOOGLE_MAP_ID` | Advanced markers on the Google map | `DEMO_MAP_ID` |
| `GOOGLE_MAPS_SERVER_KEY` | Google Elevation API (server side) | Open-Meteo elevation |
| `OVERPASS_URL` | OSM data | `https://overpass-api.de/api/interpreter` |
| `DATABASE_URL` | Postgres (Neon) for saved circuits and `/c/[id]` links | share links encode the circuit in the URL |

Restrict the browser key by HTTP referrer and API. Restrict the server key by IP.

## How it works

1. **Draw:** click waypoints. Each leg is routed over an undirected OSM road graph. One-way streets
   and turn restrictions are ignored, as on a race weekend. Close the loop, drag the start/finish
   flag, and toggle the direction.
2. **Analyse:** the engine resamples the path at 5 m, applies Gaussian smoothing, and computes
   curvature. Corners are found with hysteresis, then classified and numbered from the start line.
   Straights and kinks are listed too.
3. **Lap time:** a quasi-steady-state speed profile using grip, downforce, power, drag and braking.
4. **Feasibility:** OSM width, lanes, surface, rail, tunnels, traffic calming, a ray-cast usable
   corridor, run-off risk, visibility, gradient, self-crossing, and city-impact checks. Estimates
   are labelled as estimates. Manual overrides are supported.
5. **Pit, grid, paddock:** pit-lane windows slide along the candidate straights. Real street-circuit
   templates are applied (straight-side, Miami corner-exit branch, Jeddah outside merge, Monaco
   separated). The engine places 11 boxes, the SC1/SC2 lines and the speed-limit lines, checks the
   grid, searches for a paddock site, and estimates the pit time loss.
6. **Score:** seven weighted sub-scores, verdict gates, a grade, and race-engineer notes. Click a
   note to fly the map to it.
7. **Drive:** Street View playback with a HUD (speed, gear, next corner, sectors, minimap). It
   includes a coverage scan with a session cost cap.

## Data and terms

Map data © OpenStreetMap contributors. See `apps/web/lib/providers/TERMS.ts` for the provider terms
and storage rules. Only user waypoints and derived numbers are stored. Routed or Google-returned
geometry and Street View pano IDs are never persisted.
