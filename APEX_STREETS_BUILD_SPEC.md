# APEX STREETS: Build Specification for Claude Code

> Draw an F1 street circuit on a real map. Get length, corners, straights, elevation, a lap-time estimate, a feasibility check (including pit lane, start grid and paddock), a score out of 100, then drive it in Street View.

---

## 0. Rules for Claude Code (read first)

1. Build **milestone by milestone** (Section 14). Do not start a milestone until the previous one's acceptance tests pass.
2. **The engine is pure TypeScript with no browser or network imports.** Everything in `packages/engine` takes plain data in and returns plain data out. This is what makes it testable and lets it run in a Web Worker so analysis updates live while drawing.
3. **Every threshold lives in one file**: `packages/shared/src/config.ts`. No magic numbers in engine code. Each constant carries a provenance tag (see Section 2).
4. **Write the tests before or with each module.** Golden fixtures are given in Sections 5, 6 and 8. They must pass.
5. **Never fabricate data.** If OSM has no width or surface tag, return an estimate with `confidence: "low"` and surface that in the UI. Never present an estimate as measured.
6. **Respect provider terms** (Section 4.4). Persist only user-authored data plus our own derived results. Never persist raw Google responses.
7. After each milestone: run `pnpm test`, `pnpm typecheck`, `pnpm lint`, then commit with a clear message.
8. If a requirement here conflicts with current official docs (Google, OSM, FIA), trust the docs and leave a `// SPEC-DEVIATION:` comment explaining why.

---

## 1. Product definition

**Name:** Apex Streets.
**User:** F1 fans, sim racers, content creators, city-planning enthusiasts.
**Core loop:** Draw, Analyse, Check feasibility, Score, Drive.

| Tier | Scope |
|---|---|
| **MVP (M1-M4)** | Click waypoints, route along real roads, loop closure, length, corners, straights, elevation, Street View drive-through |
| **v1 (M5-M8)** | Lap-time model, OSM feasibility overlay, pit lane / grid / paddock module, scoring + radar chart, saved and shareable circuits |
| **v2** | Racing line, overtaking-zone analysis, community leaderboard, compare to real circuits |
| **v3** | Drivable physics mode, AI "improve this circuit" suggestions, 3D tiles view |

**Non-goals:** official FIA homologation, structural/civil engineering, anything that implies real-world approval. The UI must say "plausibility estimate, not an engineering or regulatory assessment."

---

## 2. Rules and facts, with provenance

Every constant in `config.ts` carries one of these tags in a comment.

- **[REG]** from FIA documents or Sporting Regulations (verify against the current edition before relying on it).
- **[PRESS]** reported by reputable motorsport press or an official F1 site, not read from the primary document.
- **[VENDOR]** from Google or OSM documentation.
- **[ASSUMPTION]** an engineering heuristic. Needs calibration (Section 13).

### 2.1 Circuit and start rules

| Rule | Value | Tag |
|---|---|---|
| Lap length for Grade 1 guidance | about 3.5 km to 7 km. Monaco (about 3.3 km) is the street-circuit exception, so allow 3.3 km as the lower bound for streets | [PRESS] |
| Longest straight | no more than 2 km | [PRESS] |
| Minimum track width, new permanent circuits | 12 m. Temporary street tracks such as Monaco get an exception | [PRESS] |
| Start grid width, held through the first corner | 15 m | [PRESS] |
| Grid slot spacing | 6 m generally, 8 m for F1 | [PRESS] |
| Start line to first corner | "preferably" at least 250 m | [PRESS] |
| First corner | at least 45 degrees of direction change, and radius under 300 m | [PRESS, lower confidence] |
| Width changes along the track | as gradual as possible | [PRESS] |
| Pit entry/exit | must not interfere with the racing line; cars rejoining must not collide with cars on the track | [PRESS] |
| Circuit drawings | pit entry/exit roads, Safety Car lines SC1/SC2, pit speed-limit lines, turn numbers, 50 m distance marks from the Control Line | [REG] (Appendix O / circuit licence docs) |

### 2.2 Pit lane facts

| Fact | Value | Tag |
|---|---|---|
| Pit lane minimum width, alongside the start/finish straight | at least 12 m | [PRESS] |
| "Fast lane" (nearest the pit wall) | no more than 3.5 m wide. The lane nearest the garages is the "inner lane", where work happens | [REG] 2022 Sporting Regs Art. 34.4 |
| Pit entry / exit definitions | entry runs from the first Safety Car line to the start of the pit lane; exit runs from the end of the pit lane to the second Safety Car line | [REG] 2022 Sporting Regs 34.1-34.2 |
| Default pit speed limit | 80 km/h | [REG] Art. 34.7 |
| Reduced limit | 60 km/h has been used where pit lanes are narrow: Melbourne, Monaco, Zandvoort, Singapore. Race Director may amend. Zandvoort and Singapore have since been raised to 80 | [PRESS] |
| Effect of speed limit | on a pit lane over 400 m, 60 to 80 km/h saves about 6 s | [PRESS] (verified below) |
| Garage frontage per team | pit-box to pit-box spacing about 16 m at Monaco and 14 m at Zandvoort (the tightest) | [PRESS] team-principal quote |
| Number of teams | 11 teams / 22 cars from 2026 (Cadillac added). Make `teams` configurable | [PRESS] |
| Pit lane length reference | Singapore's pit lane is over 400 m | [PRESS] |
| Pit building reference | Las Vegas: about 1,000 ft x 100 ft (about 305 m x 30 m), about 300,000 sq ft over several floors, 13 team pit areas planned | [PRESS] |

### 2.3 How real street circuits solve pits and paddock (design templates)

| Circuit | Solution | Lesson for the tool |
|---|---|---|
| **Las Vegas** | Organisers bought a block of land and built a permanent pit/paddock building. The start/finish line sits in front of it. A tunnel gives paddock access under the circuit. The site originally sloped about 25 ft and was raised to a flat plinth | Paddock needs a large, flat, buyable/available site with track-crossing access. Penalise slope |
| **Singapore** | The government provided land for the pit and paddock | Public land near the straight is a big feasibility plus |
| **Monaco** | Prefabricated temporary structures installed over weeks, removed afterwards. Pits are physically separated from the track on the promenade. The pit exit is extended past Sainte Devote so drivers must stay on a marked line | "Temporary build" is possible but expensive and a safety compromise. Allow it with a penalty |
| **Miami** | Pit lane branches off at the exit of Turn 18 | Pit entry at a corner exit is a valid template |
| **Jeddah** | Pit lane exits around the outside of Turn 2. Short pit entry/exit, which the designer said enables 1-, 2- and 3-stop strategies. Special pit-entry line rule because of speeds | Short entry/exit means less time lost. Merging near T1/T2 is a complication |
| **Melbourne** | Pit lane widened by 2 m by removing a grass verge so the pit wall sits at the track edge | Verge space is a feasibility resource |

### 2.4 Platform facts

| Fact | Tag |
|---|---|
| **Maps JS Drawing Library is removed (deprecated Aug 2025, removal May 2026).** Do not use `google.maps.drawing.*`. Build click-to-draw with map click listeners, `google.maps.Polyline` and `AdvancedMarkerElement` (or Terra Draw) | [VENDOR] |
| `DirectionsService` in the Maps JS API is also being removed. Do not rely on it | [PRESS] |
| Roads API `snapToRoads`: up to 100 points per request, optional `interpolate=true`, best when consecutive points are within 300 m, long paths need overlap between batches | [VENDOR] |
| `StreetViewService.getPanorama` supports `location`, `radius`, `preference` (NEAREST/BEST) and `sources` (e.g. OUTDOOR) | [VENDOR] |
| Street View pano IDs are stable within a session but **unstable across sessions**. Never persist them | [VENDOR] |
| Google Roads content must not be used with a non-Google map. lat/lng from several Google services may only be cached temporarily (the version of the terms we read says up to 30 days); place IDs may be cached | [VENDOR] (verify current terms) |
| OSM motorsport tags: `highway=raceway`, `raceway=pit_lane` (also seen as `raceway=pitlane`, handle both), `width=*`, `barrier=guard_rail`. The tagging scheme is still evolving | [VENDOR] |
| Elevation API request cap of 512 locations | [ASSUMPTION], verify in docs |

---

## 3. Architecture

### 3.1 Stack (decided, do not deviate)

- **Monorepo:** pnpm workspaces.
- **Web:** Next.js (App Router) + TypeScript + Tailwind.
- **Maps:** Google Maps JS API via `@googlemaps/js-api-loader` (`importLibrary`). Libraries: `maps`, `marker`, `streetView`, `elevation`.
- **Engine:** pure TS in `packages/engine`, run in a Web Worker via Comlink.
- **Geometry helpers:** `@turf/turf` (length, buffer, intersect, nearestPointOnLine), `rbush` (spatial index), `polygon-clipping` if turf boolean ops prove flaky.
- **Validation:** `zod`. **Tests:** Vitest (unit), Playwright (one e2e smoke test).
- **Charts:** Recharts (radar, elevation profile, speed trace).
- **DB (from M8):** Postgres (Supabase or Neon) with Drizzle. No PostGIS in v1, circuits are stored as JSON. Add PostGIS only if spatial queries over many circuits are needed.

### 3.2 Repo layout

```
apex-streets/
  apps/web/
    app/                      # Next.js routes
      page.tsx                # builder
      c/[id]/page.tsx         # shared circuit view
      api/overpass/route.ts   # cached Overpass proxy
      api/elevation/route.ts  # server-side elevation (uses server key)
      api/circuits/route.ts   # save/load (M8)
    components/
      MapCanvas.tsx           # map, draw interactions, overlays
      AnalysisPanel.tsx
      FeasibilityPanel.tsx
      PitPanel.tsx
      ScoreRadar.tsx
      DriveMode.tsx           # street view playback + HUD
    lib/
      googleMaps.ts           # loader, typed helpers
      engineClient.ts         # Comlink wrapper for the worker
      providers/
        roadProvider.ts       # interface
        osmGraphProvider.ts   # default router (ignores one-way)
        googleSnapProvider.ts # fallback
        elevationProvider.ts
        osmFeatureProvider.ts # Overpass -> typed features
        streetViewCoverage.ts
  packages/
    engine/src/
      geo/        project.ts resample.ts smooth.ts curvature.ts
      track/      segments.ts corners.ts straights.ts classify.ts
      physics/    cornerSpeed.ts speedProfile.ts lapTime.ts
      feasibility/ width.ts surface.ts hazards.ts runoff.ts corridor.ts
      pit/        candidates.ts placer.ts templates.ts timeLoss.ts grid.ts paddock.ts
      score/      subscores.ts aggregate.ts notes.ts
      index.ts
    shared/src/ types.ts config.ts schemas.ts
    osm/src/    overpassQueries.ts parse.ts graph.ts
  calibration/
    real_circuits.yaml        # reference data for Monaco, Baku, Singapore, ...
    run.ts                    # prints scores for real tracks
  SPEC.md                     # this file
```

### 3.3 Data flow

```
click waypoints
  -> RoadProvider (OSM graph router) -> centerline polyline (lng/lat)
  -> closed loop? -> engine.analyse(centerline, features, elevation, config)
        geo -> track -> physics -> feasibility -> pit -> score
  -> AnalysisResult (JSON) -> panels + map overlays (green/amber/red)
  -> Drive mode: path + speed profile + coverage flags -> Street View playback
```

### 3.4 Environment

```
NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY=   # referrer-restricted: Maps JS + Street View
GOOGLE_MAPS_SERVER_KEY=                # IP-restricted: Elevation REST (+ optional Roads)
OVERPASS_URL=https://overpass-api.de/api/interpreter
DATABASE_URL=                          # from M8
```

---

## 4. Data layer

### 4.1 Provider interfaces (all swappable)

```ts
interface RoadProvider {
  route(waypoints: LngLat[], opts: {closeLoop: boolean}): Promise<RouteResult>; // polyline + per-vertex road refs
}
interface ElevationProvider { sample(points: LngLat[]): Promise<number[]>; }          // metres
interface FeatureProvider   { corridor(path: LngLat[], radiusM: number): Promise<OsmFeatures>; }
interface CoverageProvider  { scan(path: LngLat[], stepM: number): Promise<boolean[]>; } // street view present?
```

### 4.2 Routing: OSM graph router (default)

Why not Google Directions/Routes: they obey one-way streets and turn restrictions. A race circuit does not. Why not only `snapToRoads`: sparse clicks can cut corners.

1. On the first click, fetch OSM `highway=*` ways in a roughly 3 km box around it (tile and cache in 1 km tiles). Build an undirected graph (ignore `oneway`, ignore turn restrictions). Include `service`, `pedestrian` and `raceway` ways, but tag them so feasibility can penalise them.
2. Snap each click to the nearest graph edge (project onto the edge geometry, split the edge).
3. Shortest path (A*, cost = length) between consecutive waypoints. Concatenate geometries and drop duplicate points.
4. "Close loop" routes last waypoint to first. If the path never crosses itself, mark it valid. If it self-intersects, flag it (Section 7, bridge/crossing check).
5. Fallback `GoogleSnapProvider`: `snapToRoads` with `interpolate=true`, batches of at most 100 points with overlap, and waypoints no more than 300 m apart (insert intermediate points).

### 4.3 OSM features for feasibility

Fetch with a corridor query (Overpass `around` with a polyline of the path, about 120 m radius), cached by tile on the server.

```
[out:json][timeout:60];
(
  way(around:120,<lat,lon,lat,lon,...>)["highway"];
  way(around:120,<...>)["building"];
  way(around:120,<...>)["railway"];
  way(around:120,<...>)["barrier"];
  way(around:120,<...>)["landuse"];
  way(around:120,<...>)["amenity"~"parking|hospital|school|fuel"];
  way(around:120,<...>)["leisure"];
  way(around:120,<...>)["natural"~"water|wood"];
  node(around:120,<...>)["natural"="tree"];
  node(around:120,<...>)["railway"="level_crossing"];
  node(around:120,<...>)["traffic_calming"];
  node(around:120,<...>)["highway"~"traffic_signals|crossing|bus_stop"];
  way(around:120,<...>)["tunnel"];
  way(around:120,<...>)["bridge"];
);
out geom;
```

Paddock candidate search (Section 8.6) uses a wider query (about 600 m around the pit-lane candidate) for `amenity=parking`, `landuse=brownfield|industrial|retail|commercial|construction`, `leisure=park|pitch|stadium`, `aeroway=*`, and large `building=*` footprints.

Required attribution in the UI: **"(c) OpenStreetMap contributors"**. Respect Overpass rate limits: debounce, cache, one request per drawing session step, not per click.

### 4.4 Legal and storage rules (enforce in code review)

- Persist: user waypoints, our computed results (numbers, scores, labels), OSM-derived data.
- Do **not** persist: Google-returned lat/lng beyond the temporary-cache window, Street View pano IDs, Places content.
- Because routing uses OSM geometry, the stored centerline is OSM-derived (fine). If the Google fallback is used, mark the circuit `geometrySource: "google"` and re-derive on load rather than storing.
- Always display the Google map when showing Google-derived content.
- Add a comment block at the top of `providers/` linking the current Google Maps Platform terms, and note "re-read before launch; the author is not a lawyer."

### 4.5 Elevation

Sample every 10 m along the resampled centerline in batches (server route, batch size per current docs, assumed 512). Smooth with a 30 m window. Elevation noise matters for gradient checks, so never compute gradient on raw samples.

---

## 5. Engine: geometry pipeline

### 5.1 Steps

1. **Project** lng/lat to local metres (equirectangular around the centroid is enough at under 10 km; add a test against turf distance, tolerance 0.1%).
2. **Resample** at uniform arc length `ds = 5 m`.
3. **Smooth** positions with a Gaussian of sigma about 8 m to remove routing jitter (keep endpoints consistent for the closed loop by wrapping).
4. **Heading** `theta_i = atan2(dy, dx)`, unwrap, then **curvature** `kappa_i = d(theta)/ds`. Radius `r = 1/|kappa|`.
5. **Segment** using hysteresis:
   - enter a corner when `|kappa| > 1/400` for at least 15 m
   - leave when `|kappa| < 1/800` for at least 15 m
   - everything else is a straight candidate
   - straight = candidate with `|kappa| < 1/1000` sustained for at least 100 m (shorter pieces are "kinks")
6. **Corner attributes:** total heading change (deg), direction (L/R), minimum radius (use the 10th percentile of `r` to resist noise), apex index (max `|kappa|`), entry/exit indices, length.
7. **Counted turn** if heading change at least 20 deg **or** min radius under 150 m. Smaller bends are "kinks" (listed, not numbered).
8. **Classification** (uses the corner-speed model from Section 6):
   - Hairpin: heading change at least 120 deg
   - Slow: apex speed under 100 km/h; Medium: 100-200; Fast: over 200
   - Chicane: two opposite-direction counted turns with gap under 60 m and each under 100 deg. Merge into one "complex" while keeping both turn numbers.
9. **Turn numbering** starts at the first corner after the start/finish line. Auto-name from the nearest OSM street name, e.g. "T7 - MG Road hairpin".

### 5.2 Worked example 1 (golden test): circle

Input: a circle of radius 100 m traced with 1,000 points.

- Length = 2 x pi x 100 = **628.3 m** (tolerance 0.5%).
- Heading change over one lap = 360 deg. Constant `|kappa| = 0.01`, so min radius = 100 m.
- Whole loop is one corner (the test must not crash on a loop with no straights).

### 5.3 Worked example 2 (golden test): stadium

Two 400 m straights joined by two semicircles of radius 100 m.

- Length = 2 x 400 + 2 x pi x 100 = 800 + 628.3 = **1,428.3 m**.
- Expected: 2 counted turns, each 180 deg (hairpin class by heading change), 2 straights of 400 m. Tolerances: length 0.5%, heading 3 deg, straight length +/- 15 m.
- Straight check: sagitta of a 165 m chord is 1 m at a radius of 165^2 / 8 = about 3,400 m, so `1/1000` is a safe straight threshold against smoothing noise.

### 5.4 Outputs

`AnalysisGeometry`: `lengthM`, `corners[]`, `straights[]`, `kinks[]`, `turnCount`, `leftRightCounts`, `longestStraightM`, `meanSpeedEstimate`, `elevation: {minM, maxM, totalClimbM, maxGradientPct, crests[]}`, `sampleDs`, `s[]`, `kappa[]`.

Crest detection: local maxima of elevation where the second derivative is strongly negative and the preceding gradient exceeds about 2%. Flag as "blind crest" when the crest radius (from the vertical curve) is small. Tag [ASSUMPTION], tune later.

---

## 6. Speed profile and lap time

Quasi-steady-state, forward-backward pass.

### 6.1 Corner speed (with aero downforce)

Balance: `m v^2 / r = mu (m g + 0.5 rho ClA v^2)`. Solving for `v`:

`v = sqrt( mu g / (1/r - k) )`, where `k = mu rho ClA / (2 m)`. If `1/r <= k` the corner is flat out (cap at `v_max`).

Defaults [ASSUMPTION]: `mu = 1.6`, `rho = 1.2`, `ClA = 4.0`, `m = 800 kg`, `v_cap = 100 m/s` (360 km/h). So `k = 0.0048` and the flat-out radius is `1/k` = **208 m**.

**Worked numbers** (use as unit tests, tolerance 0.5%):

| Radius | Corner speed |
|---|---|
| 20 m | 18.6 m/s = 67.1 km/h |
| 50 m | 32.1 m/s = 115.7 km/h |
| 100 m | 54.9 m/s = 197.8 km/h |
| 150 m | 91.7 m/s = 330 km/h (so treat as effectively flat out; cap applies by about 160 m) |
| 250 m | flat out |

### 6.2 Acceleration and braking

- Acceleration: `a = min(a_traction, (P/v - 0.5 rho CdA v^2) / m)` with `a_traction = 15 m/s^2`, `P = 750 kW`, `CdA = 1.1 m^2` [ASSUMPTION].
- Braking: constant `40 m/s^2` (about 4.1 g) in v1; speed-dependent later [ASSUMPTION].
- Braking distance check: from 300 km/h to 80 km/h at 40 m/s^2 = (83.33^2 - 22.22^2) / (2 x 40) = (6944 - 494) / 80 = **80.6 m**, taking 1.53 s. From 250 to 80 km/h: **54.1 m**.

### 6.3 Algorithm

1. `v_lim[i]` = min(corner speed at i, `v_cap`).
2. Forward pass: `v[i] = min(v_lim[i], sqrt(v[i-1]^2 + 2 a ds))`.
3. Backward pass: `v[i] = min(v[i], sqrt(v[i+1]^2 + 2 a_brake ds))`.
4. Run both passes around the loop at least twice so the start/finish seam converges.
5. Lap time = sum of `ds / v[i]`.

### 6.4 Golden test: stadium circuit

For the stadium of Section 5.3 with the defaults above and `ds = 1 m`:

- Corner speed at r = 100 m: **197.8 km/h** (this is also the minimum speed on the lap).
- Top speed reached: about **322 km/h**.
- Lap time: about **22.0 s** (tolerance 2%).

This is a toy track. Real circuits calibrate in Section 13 against known lap times of about 1:30 to 1:45.

---

## 7. Feasibility engine

Each check returns `{id, severity: "green"|"amber"|"red", sCoverage: [s0,s1][], message, confidence, source}`. Segments are coloured on the map. Any `red` check with `hardFail: true` caps the verdict (Section 9.3).

### 7.1 Road and corridor checks

| Check | Rule | Data |
|---|---|---|
| **Asphalt width** | `width` tag; else `lanes x 3.5 m`; else default per `highway` class (`motorway/trunk 14`, `primary 10.5`, `secondary 8.75`, `tertiary 7`, `residential 6`, `service 4`, `raceway 12`) with `confidence: "low"`. 12 m or more green, 10-12 m amber (needs a street-circuit dispensation, Monaco-class), under 10 m red | OSM tags [ASSUMPTION] |
| **Usable corridor width** | Cast rays perpendicular to the centerline every 10 m, left and right, until the first building, wall/fence barrier, water or tree row. Corridor = left + right free distance. If asphalt is under 12 m but corridor is 16 m or more, amber with "needs widening or carriageway merge (Las Vegas modified about 3 miles of public road)" | OSM geometry [ASSUMPTION] |
| **Width change rate** | Width should change gradually. Flag more than 2 m change per 50 m | derived |
| **Surface** | `asphalt`/`concrete` green; `paving_stones`, `cobblestone`, `sett` red; unknown amber (low confidence). `smoothness` worse than `good` amber | OSM |
| **Tram / rail** | `railway=tram|light_rail|rail` within 3 m of the centerline, or on a crossing: red (hard fail for rail crossings) | OSM |
| **Level crossings** | any `railway=level_crossing` on the path: red, hard fail | OSM |
| **Tunnels / bridges** | `tunnel=yes`: amber (visibility, comms, no run-off, safety), `bridge=yes`: amber (load, expansion joints) | OSM |
| **Traffic calming** | `traffic_calming=*` (humps, tables, chicanes): red per instance | OSM |
| **Roundabouts** | `junction=roundabout`: amber, check radius and central island | OSM |
| **Gradient** | steepest over 10% amber, over 14% red [ASSUMPTION]. Braking-zone gradient matters most | Elevation |
| **Self-crossing** | path crosses itself at grade: red unless one segment has `bridge/tunnel`. Detect with segment intersection | derived |
| **Direction of travel changes** | very sharp (under 8 m radius) bends: red, a car cannot physically turn. Minimum turning circle of an F1 car is large | derived [ASSUMPTION] |
| **Car geometry at hairpins** | F1 car about 5.5 m long, 2 m wide [ASSUMPTION]. A hairpin needs width to rotate through the turn: width at apex must exceed car width plus a clearance factor | geometry |

### 7.2 Run-off and safety proxies

Street circuits rely on barriers, not gravel (cars are not expected to leave the road safely). For each counted corner and each braking zone:

1. **Straight-on free distance:** from the braking point, cast a ray along the final approach heading. Distance to the first building/wall/pole is `d_free`.
2. **Approach speed `v_in`** from the speed profile.
3. **Risk index** = f(v_in, d_free, impact angle). Default: `risk = clamp((v_in^2 / (2 x 40)) / max(d_free, 1), 0, 2)`. Under 0.5 is green (could stop within the free distance), 0.5-1 amber, over 1 red. Impact angle sharper than 20 degrees from the barrier is amber (see [ASSUMPTION]).
4. **Barrier setback:** corridor should allow asphalt + 2 x 1.5 m (barrier, fence) [ASSUMPTION]. If not, amber.
5. **Visibility:** blind crest or sight line under braking distance (use 2D line of sight past buildings) is amber/red.

### 7.3 Logistics and city-impact checks

| Check | Rule | Data |
|---|---|---|
| Emergency services | Hospitals/schools/fuel stations directly on the route: amber (access), medical centre site must exist near the pit lane | OSM POI |
| Arterial disruption | Share of path on `primary|trunk|motorway`: more than 40% amber | OSM |
| Public transit | Bus stops/stations on route: amber each | OSM |
| Spectator capacity | Free area within 60 m of the track not covered by buildings/water: used by the Spectator score | OSM geometry |
| Street View coverage | Fraction of samples with coverage. Under 90% amber, under 60% red (affects drive mode only, not feasibility) | coverage scan |

---

## 8. Pit lane, start grid and paddock (detailed)

This module decides whether the circuit can host the race operation, not just the lap.

### 8.1 What must exist

A circuit needs: a **start grid**, a **pit lane** (entry road, fast lane, working lane, garages, exit road) alongside the start/finish straight, **Safety Car lines SC1/SC2**, pit speed-limit lines, a **paddock** (team motorhomes/logistics, TV compound, race control, medical centre, timing) with access to the back of the garages, and **service/emergency access** across or around the track.

### 8.2 Inputs and outputs

```ts
interface PitComplex {
  side: "left" | "right";                 // relative to direction of travel
  straight: { s0: number; s1: number };   // host straight
  template: "straight-side" | "corner-exit-branch" | "outside-merge" | "monaco-separated";
  entry:  { sc1: number; entryLine: number; roadPolyline: LngLat[] };
  lane:   { s0: number; s1: number; lengthM: number;
            fastLaneWidthM: number;       // <= 3.5
            workingLaneWidthM: number;
            wallOffsetM: number };
  boxes:  { team: number; s: number; centre: LngLat }[];
  exit:   { exitLine: number; sc2: number; roadPolyline: LngLat[]; mergeLengthM: number };
  garageFootprint: Polygon;               // frontage x depth
  pitBuildingFootprint?: Polygon;
  speedLimitKph: 80 | 60;
  paddock: PaddockSite | null;
  grid: GridCheck;
  timeLoss: PitTimeLoss;
  checks: Check[];
  score: number;                          // 0-100, feeds the Pit & Start sub-score
}
```

### 8.3 Constants (config.ts)

| Constant | Default | Tag |
|---|---|---|
| `teams` | 11 | [PRESS] |
| `boxSpacingM` | 15 (min 14, comfortable 16) | [PRESS] |
| `garageFrontageM` | `teams x boxSpacing` = **165 m** (154 m at 14, 176 m at 16) | derived |
| `pitLaneMinWidthM` (track edge to garage face) | 12 | [PRESS] |
| `fastLaneMaxWidthM` | 3.5 | [REG] |
| `garageDepthM` | 11 | [ASSUMPTION] |
| `serviceRoadM` | 4 | [ASSUMPTION] |
| `lateralCorridorNeededM` | `pitLaneMinWidth + wall(1) + garageDepth + serviceRoad` = **about 28 m** (sanity check: Las Vegas pit building is about 30 m wide) | derived |
| `laneMarginM` (extra lane before first and after last box) | 40 each | [ASSUMPTION] |
| `laneLengthMinM` | `garageFrontage + 2 x margin` = **245 m** | derived |
| `laneLengthComfortM` | 350 | [ASSUMPTION] |
| `pitSpeedKph` | 80, or 60 if corridor under 12 m or box spacing under 15 | [REG]/[PRESS] |
| `gridSlots` | 22 | derived from teams |
| `gridSlotSpacingM` | 8 | [PRESS] |
| `gridWidthM` | 15 | [PRESS] |
| `startToT1PreferredM` | 250 | [PRESS] |
| `exitAccel` | 12 m/s^2 | [ASSUMPTION] |
| `exitMergeMinM` | 150 | [ASSUMPTION] |
| `paddockCompoundMinM2` | 25,000 | [ASSUMPTION], calibrate |
| `paddockMaxDistFromPitM` | 400 | [ASSUMPTION] |
| `paddockMaxSlopePct` | 2 | [ASSUMPTION] |

### 8.4 Start grid check

Worked example, F1 grid with 22 cars:

1. Grid length = 22 slots x 8 m = **176 m** (staggered, consecutive slots 8 m apart).
2. Add the preferred 250 m from the start line to the first corner: 176 + 250 = **426 m** of road that is straight (or nearly so) and at least 15 m wide, ending at the first corner's braking point.
3. Compare with the longest straight that contains the start/finish line. Shortfall becomes a check: 426 m or more green, 300-426 m amber (compact grid, first corner is a pile-up risk), under 300 m red.
4. First corner: heading change at least 45 degrees and radius under 300 m [PRESS, lower confidence]. If it is a flat-out kink or a 90-degree corner right at the grid end, say which.
5. Grid width: asphalt at the grid must be at least 15 m through to the first corner. Under 15 m is amber (it is a rule in the sources), under 12 m red.
6. Pole position side: the pole slot goes on the racing-line side that shortens the run to T1 (inside of the first corner). Output it as a label.

### 8.5 Pit lane placement algorithm

`PitPlacer.place(geometry, features, config) -> PitComplex[]` returns ranked candidates.

**Step 1: candidate straights.** Every straight of at least `laneLengthMin + entry decel allowance` and also gently curved sections with `|kappa| < 1/1500`. Evaluate left and right sides.

**Step 2: slide a window.** For each candidate, slide the pit lane (`lane.s0 .. lane.s1`) along the straight in 10 m steps. The start/finish line is also a variable: preferred location is inside the lane span. Reject windows where the grid check (8.4) fails badly, then score the rest.

**Step 3: hard constraints.**

1. *Lateral corridor:* the polygon from the track edge outward by `lateralCorridorNeededM`, over the lane length, must not intersect buildings, water, rail or protected barriers. Compute the free width with the same ray-casting used for the corridor check. If free width is 12-28 m, the pit lane can exist but the garage/paddock must sit elsewhere (use the "tunnel" template). If under 12 m, reject.
2. *No racing-line interference:* the pit entry and exit polylines must not cross the centerline or the racing line, and must stay on the same side as the garages.
3. *Entry deceleration:* entry line must be far enough before the lane start to slow from the straight-end speed to the pit speed. Distance from Section 6.2, times a 1.5 safety factor. Worked: 300 to 80 km/h needs 80.6 m, so use **about 121 m**.
4. *Exit merge:* the exit's merge point must be at least `exitMergeMinM` before the next braking zone. Worked: leaving at 80 km/h (22.2 m/s) and reaching 150 km/h (41.7 m/s) at 12 m/s^2 takes (41.67 - 22.22) / 12 = 1.62 s and covers about 31.9 x 1.62 = **51.8 m** of straight. The 150 m minimum includes merge geometry and safety margin.
5. *Gradient:* the lane should be flat. Over 3% is amber, over 5% red [ASSUMPTION].

**Step 4: pick a template** (Section 2.3).

| Template | When | Penalty |
|---|---|---|
| `straight-side` | normal: lane parallel to the start/finish straight, entry diverging before or at the end of the last corner, exit merging after the line | none |
| `corner-exit-branch` | no suitable straight before the last corner; entry branches at a corner exit (Miami) | small |
| `outside-merge` | exit has to wrap around the outside of T1/T2 (Jeddah) | medium, unsafe if the exit merges inside a braking zone |
| `monaco-separated` | pit lane physically separated from the track, long exit lane on a marked line | large, label "legacy exception" |

**Step 5: place the boxes.** `teams` boxes spaced by `boxSpacingM`, centred in the inner lane, starting `laneMargin` after the lane start. Output box centres and the garage footprint (frontage x garageDepth).

**Step 6: Safety Car lines and speed limit lines.** Output SC1 at the start of the pit entry, SC2 at the end of the pit exit, plus pit speed-limit entry and exit lines, exactly as the FIA drawing standard lists them (pit entry and exit roads, SC1/SC2, speed limit lines).

**Step 7: pit speed limit.** 80 km/h, or 60 km/h if the corridor is under 12 m or box spacing under 15 m (the reason narrow pit lanes got 60). Flag amber when 60.

**Step 8: compute time loss.**

`pitLoss = (L_total / v_pit - L_total / v_local) + t_stationary + t_accel_decel`

Worked numbers for a 400 m lane:

- At 60 km/h (16.67 m/s): 400 / 16.67 = **24.0 s**.
- At 80 km/h (22.22 m/s): 400 / 22.22 = **18.0 s**.
- Raising the limit saves **6.0 s**, which matches the press figure for a 400 m+ lane (golden test).
- Racing the same 400 m at 180 km/h (50 m/s) takes 8.0 s, so the lane-only loss at 80 km/h is 18.0 - 8.0 = **10.0 s**. Add about 2.5 s stationary ([ASSUMPTION]) and the accel/decel term.
- Calibrate the total against published pit-loss figures for real circuits (Section 13). Shorter total entry-lane-exit means less time lost, which makes 1-, 2- and 3-stop strategies viable (Jeddah's designer's point), so shorter is better for the Racing score, within safety limits.

### 8.6 Paddock site search

1. Query OSM within about 600 m of the pit lane for candidate polygons: `amenity=parking`, `landuse=brownfield|industrial|retail|commercial|construction`, `leisure=park|pitch|stadium`, `aeroway=*`, and large `building` footprints (convention centres, stadiums, warehouses).
2. Union touching candidates into sites (adjacent car parks are one site).
3. Score each by: area (compare against `paddockCompoundMinM2`), distance to the pit lane (`paddockMaxDistFromPitM`), flatness (slope from sampled elevation, Las Vegas needed a raised plinth for a 25 ft slope), whether it is adjacent to the pit lane's back side or separated by the track.
4. **Track-crossing access:** if the best site is across the circuit from the pit lane, require a crossing (tunnel or bridge), as Las Vegas did. Amber and add a cost label "needs tunnel or bridge".
5. **Ownership/availability label** from landuse (public land such as parks and car parks is easier; Singapore's government supplied land; Las Vegas bought a block). Output `availability: "public-likely" | "private-likely" | "unknown"`, low confidence.
6. **No site found:** fall back to "temporary build on closed streets" (Monaco model): amber, big logistics penalty, explain it.

### 8.7 Pit/paddock checks (emit as `Check`s)

`pit.lane.length`, `pit.lane.corridor`, `pit.entry.decel`, `pit.exit.merge`, `pit.racingline`, `pit.fastlane.width`, `pit.speedlimit`, `pit.box.spacing`, `pit.paddock.site`, `pit.paddock.access`, `pit.paddock.slope`, `pit.medical`, `grid.length`, `grid.width`, `grid.t1`.

### 8.8 FIA-style export (nice to have, M8+)

Export the circuit as GeoJSON and as a layered drawing following the FIA drawing standard layer names (e.g. `F1_PIT_LANE` polyline containing the entry, lane and exit; `F1_GUARDRAIL`; `F1_TRACK_WHITELINING`). Include 50 m distance marks from the Control Line and turn numbers. This is a presentation feature, not compliance.

---

## 9. Scoring (0-100)

### 9.1 Weights

| Sub-score | Weight | What it measures |
|---|---|---|
| Racing quality | 22 | overtaking spots, corner variety, flow, braking zones after long straights, lap-time plausibility, pit-time-loss strategy variety |
| Driver challenge | 12 | technical sections, elevation change, walls close to the line |
| Spectacle | 12 | landmarks, waterfront, iconic views |
| Safety | 18 | run-off proxies, barrier room, visibility, blind crests |
| Feasibility | 14 | road checks from Section 7.1 |
| **Pit and start complex** | **14** | Section 8: lane, grid, pit entry/exit, paddock |
| Spectators and logistics | 8 | free area for grandstands, access, city disruption |

Total 100.

### 9.2 Sub-score formulas (defaults, all tunable)

Each sub-score is 0-100, then multiplied by weight/100.

- **Racing quality:**
  - Overtaking zones: count straights of at least 500 m followed by a slow/medium corner within 150 m of braking. 0 zones = 0, 1 = 50, 2 = 80, 3+ = 100.
  - Corner variety: Shannon entropy of {hairpin, slow, medium, fast, chicane} counts, normalised.
  - Flow: share of consecutive corner pairs with a straight/medium link between them (not constant stop-start).
  - Lap time in 85-110 s: full marks; falling off linearly outside 70-130 s.
  - Strategy variety: pit-loss under about 22 s full marks, falling off with time lost (calibrate).
  - Average these.
- **Driver challenge:** corner count in 14-22 (full marks), elevation range, share of the lap within 2 m of a wall, count of fast corners and complexes.
- **Spectacle:** OSM `tourism=attraction`, `historic=*`, `waterway`/`natural=water`/`coastline` within 100 m, `leisure=park` within 60 m, counted per kilometre, capped. Optional Places add-on (compute and discard, never store).
- **Safety:** mean of `1 - clamp(risk)` over corners and braking zones; penalise blind crests, tunnels, and width under the grid width at the grid.
- **Feasibility:** 100 minus weighted severity: red = 12, amber = 4 per kilometre-equivalent, floored at 0.
- **Pit and start:** 40% lane (length, corridor, geometry), 20% entry/exit, 20% grid, 20% paddock, minus the template penalty.
- **Spectators/logistics:** free spectator area per km, disruption share, hospital/school conflicts.

### 9.3 Verdict gates

- **Not feasible:** any hard fail (rail crossing, no possible pit lane, width under 8 m anywhere, self-crossing at grade, length outside 3.0-7.5 km).
- **Possible with major works:** no hard fail but three or more red checks, or the pit/paddock sub-score under 40.
- **Plausible:** everything else.

Grades: A at 85 or more, B 70, C 55, D 40, F below. Hard fails show the grade but cap the headline at "Not feasible".

### 9.4 Plain-language notes

Generate 5-8 notes ordered by impact, written as a race engineer would: e.g. *"T7 is a 38 m-radius hairpin with only 11.2 m of asphalt. Cars cannot run side by side."*, *"Pit lane is 310 m, below the 350 m comfort length. A stop will cost about 21 s."*, *"Best paddock site is across the circuit. A tunnel is needed, as in Las Vegas."* Every note links to its map location (`s` range) so clicking it flies the map there.

---

## 10. UI/UX spec

### 10.1 Layout

Full-screen map. Left drawer: tools. Right panel: tabs **Analysis, Feasibility, Pit & Grid, Score**. Bottom: elevation + speed trace with a draggable cursor that moves a marker on the map. Top bar: circuit name, Save, Share, Drive, units toggle (km/mi).

### 10.2 Drawing interaction (no Drawing Library)

- **Draw mode:** click to add a waypoint (draggable `AdvancedMarkerElement`). After each click, call `RoadProvider.route` and draw the polyline. Show a spinner only on that segment.
- Right-click or Backspace removes the last waypoint. Drag a waypoint to reroute. Double-click the line to insert a waypoint.
- **Close loop:** a "Close loop" button, or clicking the first waypoint, routes last to first.
- **Start/finish:** a draggable flag constrained to the path. Default: middle of the longest straight.
- **Direction toggle** (clockwise / anticlockwise).
- Live metrics (length, turns) update as you draw (analysis runs in the worker, debounced 150 ms).
- Undo/redo stack.

### 10.3 Overlays

- Feasibility colouring of the polyline: green / amber / red by the worst check covering each segment.
- Numbered turn markers with names. Straights shaded. Overtaking zones highlighted.
- **Pit complex layer:** pit lane polyline, SC1/SC2 and speed-limit lines, box markers, garage footprint, paddock candidate polygon, with a toggle and a "try another placement" button cycling ranked candidates.
- Corridor-width heat strip along the track (optional).

### 10.4 Panels

- **Analysis:** length, lap time estimate, turn count (L/R), longest straight, elevation stats, corner table (number, name, type, angle, min radius, apex speed). Sorting and click-to-fly.
- **Feasibility:** grouped checks with severity chips and confidence labels. Low-confidence items show a dotted icon and a tooltip explaining the estimate. Manual override fields for road width and surface per section (an override replaces the estimate and is labelled "user override").
- **Pit & Grid:** pit lane length, template, speed limit, time-loss estimate, box spacing, grid length vs available straight, paddock site (area, distance, slope, access, availability), and its checks.
- **Score:** radar chart of the 7 sub-scores, big score and grade, verdict, notes, and a **compare** dropdown to overlay real circuits from `calibration/real_circuits.yaml`.

### 10.5 Responsive/accessibility

Panels collapse to a bottom sheet on mobile. Colour is never the only signal (icons and labels with severity). All controls keyboard reachable.

---

## 11. Drive-through mode

### 11.1 Preparation (at analysis time)

1. Resample the path every 12 m for playback.
2. **Coverage scan** every 25 m with `StreetViewService.getPanorama({location, radius: 30, source: OUTDOOR, preference: NEAREST})`. Store only `hasCoverage: boolean` per sample (not pano IDs, which are unstable across sessions). Limit concurrency (about 6) and add quotas to control cost.
3. Mark gaps. In drive mode, jump across gaps with a "no imagery" banner and a map-view picture-in-picture.

### 11.2 Playback

- Per frame: compute the target `s` from the speed profile and elapsed time, find the nearest sample, call `getPanorama` for that location (cache results in memory for the session only), then `panorama.setPano(...)` and `setPov({heading: tangentHeading, pitch: 0})`.
- Look ahead: preload the next 10 panoramas to avoid stalls.
- At race speed (up to about 83 m/s) step density would be extreme. Provide a **speed scale** control (0.25x - 4x of real speed) and a **smooth cinematic mode** that skips panoramas so playback stays near 4-6 hops per second, with a note that Street View hops between discrete panoramas.
- **HUD:** speed (km/h), gear (derived from speed bands), corner name/number and distance to the next corner, sector time (3 sectors at thirds of the lap by distance), lap timer, minimap with position, and the pit lane highlighted when passing it.
- Modes: **Cinematic** (auto-camera, default), **Onboard** (low pitch, forward only), **Free look** (user rotates).
- Controls: play/pause, scrub bar, jump to turn N, speed scale, exit.

### 11.3 Pit lane in the drive

When the lap passes the pit entry, show a "pit entry (80 km/h)" label. Optional "Drive the pit lane" button that plays only the pit lane polyline.

---

## 12. Persistence and sharing (M8)

```ts
type StoredCircuit = {
  id: string; name: string; createdAt: string; ownerId?: string;
  waypoints: LngLat[];           // user-authored clicks
  closed: boolean; direction: "cw" | "ccw";
  startFinishS: number;          // arc length position
  overrides: { widthBySection?: {s0:number;s1:number;m:number}[]; ... };
  pitChoice?: { candidateIndex: number; side: "left"|"right" };
  geometrySource: "osm" | "google";
  result?: { lengthM: number; turns: number; score: number; subscores: Record<string, number>; grade: string; verdict: string }; // derived numbers only
  engineVersion: string;
};
```

- Do **not** store the routed polyline or Google-derived coordinates. Re-route on load (cache in IndexedDB per session).
- Shareable URL `/c/[id]`: loads waypoints, re-runs everything.
- Anonymous save via a signed edit token in localStorage. Add auth later if needed.
- API: `POST /api/circuits`, `GET /api/circuits/:id`, `PUT` with the edit token.

---

## 13. Testing and calibration

### 13.1 Unit tests (must pass)

- Projection vs turf distance within 0.1%.
- Circle: 628.3 m, one 360-degree corner (Section 5.2). Stadium: 1,428.3 m, two hairpins, two 400 m straights (Section 5.3).
- Corner speeds table (Section 6.1) and braking distances (Section 6.2).
- Stadium lap time about 22.0 s, top speed about 322 km/h, min 197.8 km/h (Section 6.4).
- Pit time: 400 m at 60 vs 80 km/h = 24.0 s vs 18.0 s, saving 6.0 s. Entry decel 80.6 m x 1.5 = about 121 m. Exit accel 51.8 m. Grid 176 m + 250 m = 426 m. Garage frontage 11 x 15 = 165 m.
- Width fallback table, surface classification, level crossing hard fail.
- Corner hysteresis does not flicker on noisy input (fuzz with 0.5 m noise).

### 13.2 Synthetic feasibility fixtures

Hand-build small GeoJSON worlds: a clean boulevard (pass), a boulevard with a level crossing (hard fail), a street with a building 6 m from the track (pit corridor reject), a car park next to a straight (paddock site found), a hill (slope penalty).

### 13.3 Real-circuit calibration (important)

Create `calibration/real_circuits.yaml` with, for each of Monaco, Baku, Singapore (Marina Bay), Jeddah, Las Vegas, Miami, Melbourne (Albert Park): official length, turn count, longest straight, known lap time range, pit lane length, pit speed limit, and number of garages. Build circuits for them from OSM (`highway=raceway` ways or hand-drawn waypoints) and run the pipeline. **Pass criteria:**

- Computed length within 2% of official, turn count within +/- 3.
- Lap time within 8% of real qualifying times.
- All of them score at least 65 and are not "Not feasible" (they host F1). If a real circuit fails a rule, the rule is wrong or the config is too strict. Fix the rule, not the circuit. Log each such case in `calibration/NOTES.md`.
- The pit lane length, time loss and paddock site estimates should be sane for these. Use the results to tune `[ASSUMPTION]` values.

OSM note: pit lanes are tagged `highway=raceway` + `raceway=pit_lane` (some use `raceway=pitlane`). Handle both and verify in Overpass Turbo before depending on them.

---

## 14. Milestones, acceptance, and prompts

### M0: Scaffold
Monorepo, Next.js app, empty engine/shared packages, Vitest, CI script, `config.ts` skeleton with provenance tags, env handling.
**Accept:** `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm dev` all work. Map loads with the browser key.

### M1: Draw and route
Click waypoints, OSM graph router, closed loop, drag/insert/undo. Overpass proxy with tile cache.
**Accept:** draw a 3-4 km loop around a real neighbourhood in under a minute. It follows roads (including one-way streets in the wrong direction). Reload does not lose the circuit (localStorage).

### M2: Geometry engine
Section 5 in full, plus length/turn count/straights in the Analysis panel (worker).
**Accept:** all Section 5 and 13.1 geometry tests. Panel updates under 300 ms for a 5 km path.

### M3: Elevation + speed profile + lap time
Elevation sampling, smoothing, gradient/crest detection, Section 6.
**Accept:** golden numbers in 6.1/6.2/6.4. Elevation chart linked to the map marker.

### M4: Street View drive-through
Coverage scan, playback, HUD, controls.
**Accept:** drive a full circuit with and without gaps. No crashes on missing imagery. Speed scale works. Cost guard in place.

### M5: Feasibility overlay
OSM corridor fetch, Section 7 checks, coloured polyline, Feasibility panel with overrides.
**Accept:** synthetic fixtures (13.2) pass. Overrides change colours instantly.

### M6: Pit lane, grid and paddock
Section 8 in full: placer, templates, grid check, paddock search, time-loss, map layer, Pit & Grid panel.
**Accept:** all Section 8 worked numbers pass as tests. On a drawn circuit the tool proposes at least one pit candidate or explains why none exists. Cycling candidates works.

### M7: Scoring
Section 9, radar chart, grade, verdict, notes with click-to-fly.
**Accept:** verdict gates behave as specified. Calibration run (13.3) produces scores for the 7 real circuits.

### M8: Save and share
Persistence, share URL, FIA-style GeoJSON export, polish.
**Accept:** shared link reproduces the same score within 1 point (engine version pinned).

**Prompt pattern for each milestone** (give Claude Code exactly this):

> Read SPEC.md. Implement Milestone N only. Follow Section 0. Write the tests first for the golden values listed. When done, run the tests, typecheck and lint, then summarise what changed and what is deliberately left for later. Do not touch later milestones.

---

## 15. Cost, quotas, and safety rails

- Debounce all provider calls. Cap Overpass to one corridor query per analysis run and cache by tile.
- Street View coverage scans are the main Google cost driver. Cap per session (e.g. 300 lookups) and cache in memory.
- Never call Google services in a loop from the worker. Providers live on the main thread or server.
- Rate-limit the Overpass proxy per IP.
- Keys: restrict browser key by referrer and API, server key by IP.

## 16. Risks and open questions

1. **Width data is patchy in OSM.** Low-confidence estimates are the default. Manual overrides are a first-class feature.
2. **Google terms** restrict caching and mixing providers. Re-read before launch, especially the Elevation and Street View sections.
3. **Street View hops** between discrete panoramas. High-speed playback will never be silky. The speed scale and cinematic mode manage expectations.
4. **FIA numbers marked [PRESS] or [ASSUMPTION]** need checking against the current FIA Appendix O / Grade 1 documents and F1 Sporting Regulations before you make any public claim. The 12 m pit lane width and the first-corner radius/angle rule come from secondary sources.
5. **2026 regulation changes** (e.g. overtaking aids, pit speed limits) may change the scoring logic. Keep rules in config, not code.
6. **Divided roads** (like the Las Vegas Strip) are two OSM ways. v1 treats each carriageway separately and uses usable-corridor width to flag the merge. A proper merged-carriageway model is a v2 item.
7. **Unverified details to confirm in docs:** Elevation API batch size, current Routes/Roads quotas, current text of the Google Maps Platform terms.

---

## 17. Sources consulted (for you to re-check)

- FIA circuit drawing standard and Appendix O (circuit drawing requirements, pit entry/exit roads, SC lines, FIA layer names).
- Motorsport.com / Autosport explainers on FIA Grade 1 requirements (12 m width, 15 m grid, 250 m to first corner, pit lane at least 12 m wide, pit entry/exit must not interfere with the racing line).
- F1 Sporting Regulations 2022 Art. 34 (pit lane definitions, 3.5 m fast lane, 80 km/h limit) and press on 60 vs 80 km/h limits (formula1.com, the-race.com, autosport.com).
- Autosport / RaceFans on pit box spacing (Monaco about 16 m, Zandvoort 14 m).
- Press and construction coverage of the Las Vegas paddock building and Singapore/Monaco/Miami/Jeddah pit solutions (ENR, Motor Sport Magazine, RacingNews365, McLaren track guides).
- Google Maps Platform documentation: deprecations (Drawing Library), Roads API snap to roads, StreetViewService, Service Specific Terms.
- OpenStreetMap wiki and community forum: Motorsports tagging (`highway=raceway`, `raceway=pit_lane`).
