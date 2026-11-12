# Calibration notes (SPEC 13.3)

Run with `pnpm calibrate` (or `pnpm calibrate <id>`). Overpass responses are cached in
`calibration/.cache` (git-ignored). Results go to `calibration/results.json` and feed the
"Compare with" dropdown in the Score tab (`apps/web/lib/realCircuits.json`).

Pass criteria: length within 2%, turn count within ±3, lap within 8% of the recent pole, score at
least 65, and not "Not feasible". When a real F1 circuit fails a rule, the rule is wrong or the
config is too strict. Fix the rule, not the circuit, and log the change here.

## How each circuit is built

- **Waypoint circuits** (Monaco, Baku, Singapore, Las Vegas, Melbourne): hand-placed waypoints,
  matched to the real circuit's street names in the OSM data and routed over OSM roads, the same way
  a user draws a circuit. The router also uses any `highway=raceway` ways in the area, because
  dedicated circuit roads (Singapore's pit straight, for example) exist only as raceway ways.
- **Raceway circuits** (Jeddah, Miami): OSM `highway=raceway` ways in a bbox, chained into a loop.
  At each junction the chaining takes the straightest continuation. Pit lanes are excluded by
  `raceway=pit_lane|pitlane` or by a name containing "pit".
- **OSM gap links:** Singapore's Anderson Bridge is mapped as a pedestrian way that isn't joined to
  Connaught Drive or Fullerton Road. Two short `links` in `real_circuits.yaml` (25 m and 13 m) bridge
  the gaps. Without them the router detours over Cavenagh Bridge (+600 m).
- **Approximations:** Las Vegas's paddock and pit-straight section is on private land that isn't in
  the OSM road network. The loop substitutes public roads (Flamingo Road and Howard Hughes Parkway)
  between Koval Lane and the Sphere, so its turn count and lap time are not meaningful. Baku omits the
  narrowest castle-section streets, which is why it comes out 3.5% short.

## Rule changes made because a real circuit failed

1. **Width hard fail ignores estimates** (`road.width.min`). With the SPEC width defaults
   (tertiary 7 m, residential 6 m), most of Monaco would hard-fail the "width under 8 m anywhere"
   gate on *estimated* widths. Only a tagged (measured) width under 8 m is now a hard fail.
   Low-confidence estimates under 10 m stay red, but they don't decide the verdict. This also follows
   SPEC rule 0.5: never present an estimate as measured.
2. **`layer` counts as grade separation for self-crossings** (`road.selfCrossing`). Jeddah's OSM
   ways cross with `layer=-1` and no `tunnel`/`bridge` tag. Any non-zero `layer` on either side of
   a crossing is now treated as grade-separated (amber, not a hard fail).
3. **Out-and-back spur check added** (`road.uTurn`). Calibrating Monaco showed that a waypoint on a
   dead end makes the router go out and back, which doubled the turn count. A first version flagged
   any turn of 160 degrees or more under 15 m radius, but that wrongly flagged Monaco's real Grand
   Hotel hairpin. The check is now geometric: the path 30 m before and after the apex comes within
   6 m of itself. Spurs do that; a real hairpin stays a diameter apart.
4. **Only explicit `width` tags hard-fail.** With full corridor data, Monaco hard-failed on widths
   derived from `lanes x 3.5 m` (Boulevard Albert 1er, Avenue d'Ostende, Boulevard Louis II at
   "7 m"). Lane counts ignore parking lanes and the opposite carriageway, so lane-derived widths are
   now treated as estimates. They stay red, but only a tagged `width` (or a user override) under
   8 m is a hard fail.
5. **Corridor data uses bbox queries.** The spec's `around:R,polyline` Overpass filter returned
   empty results on the public servers, so every feasibility check silently ran without buildings.
   Queries are now tile-aligned bboxes clipped to R locally (`clipToCorridor`). See SPEC-DEVIATION
   in `packages/osm/src/overpassQueries.ts`.

## Results (latest run)

All seven circuits, with full corridor and paddock data (2026-11-12; see `results.json` for every
number). Pass marks: length ±2%, turns ±3, lap ±8%, score ≥ 65, not "Not feasible".

| Circuit | Length (calc / official) | Turns | Lap (calc / pole) | Score | Verdict |
|---|---|---|---|---|---|
| Monaco | 3,275 / 3,337 m (−1.9%) ✓ | 17 / 19 ✓ | 67.4 / 70.3 s (−4.1%) ✓ | 50.4 ✗ | Possible with major works ✓ |
| Baku | 5,793 / 6,003 m (−3.5%) ✗ | 17 / 20 ✓ | 97.8 / 101.4 s (−3.5%) ✓ | 75.4 ✓ | Possible with major works ✓ |
| Singapore | 5,085 / 4,940 m (+2.9%) ✗ | 24 / 19 ✗ | 97.7 / 89.5 s (+9.2%) ✗ | 61.9 ✗ | Possible with major works ✓ |
| Jeddah | 6,189 / 6,174 m (+0.2%) ✓ | 24 / 27 ✓ | 95.6 / 87.5 s (+9.3%) ✗ | 81.5 ✓ | Plausible ✓ |
| Las Vegas (approx.) | 6,156 / 6,201 m (−0.7%) ✓ | 29 / 17 ✗ | 112.0 / 92.3 s (+21%) ✗ | 64.0 ✗ | Plausible ✓ |
| Miami | 5,410 / 5,412 m (−0.04%) ✓ | 16 / 19 ✓ | 88.5 / 87.2 s (+1.4%) ✓ | 75.2 ✓ | Plausible ✓ |
| Melbourne | 5,256 / 5,278 m (−0.4%) ✓ | 19 / 14 ✗ | 82.2 / 75.9 s (+8.3%) ✗ | 63.8 ✗ | Possible with major works ✓ |

**Summary:** no real circuit is "Not feasible". Length is within 2% for 5 of 7, and Baku and
Singapore are within 4%. The lap model is good on technical tracks (Monaco, Baku, Miami) but about
8–9% slow on fast tracks with long sweepers (Jeddah, Singapore, Melbourne). Three circuits reach
the 65-point score target.

**Patterns:**
- **Too many turns on fast tracks:** Melbourne and Singapore count flat-out sweepers and
  junction wiggles in the OSM geometry as turns, because a heading change of 20 degrees or more
  counts as a turn even when the bend is taken flat out.
- **Low scores:** Monaco, Singapore and Melbourne lose points on feasibility (narrow *estimated*
  widths on secondary and residential streets) and on safety (walls close to the line).

Monaco is the hardest case, which is expected: the spec itself calls its pit and paddock a "legacy
exception". It scores lowest on safety (37: walls at the line, short run-off), feasibility (40:
narrow estimated widths) and pit and start (23: a 120 m start straight, no room beside the track).

## Open tuning items ([ASSUMPTION] values)

- **Fast-track laps +8–9%** (Jeddah, Singapore, Melbourne). Long flat-out curves are limited by the
  smoothed curvature of OSM polylines. Candidates: a higher `clA` (real F1 cars are nearer 4.5–5),
  or less curvature smoothing on long arcs. Changing `clA` also changes the SPEC 6.1 golden corner
  speeds, so the golden tests would need to pin the spec defaults explicitly.
- **Counted turns.** Consider not counting corners whose apex speed is above the flat-out speed
  (`v_cap`), so flat sweepers stop inflating the turn count. That would fix Melbourne (19 → about 14).
- **Score target.** Monaco, Singapore and Melbourne sit at 50–64. The feasibility penalty for
  low-confidence width estimates is probably too heavy for real street circuits, which close and
  widen roads temporarily.
- **Pit lane lengths and time loss.** The reference values in `real_circuits.yaml` are `null` until
  checked against primary sources.
