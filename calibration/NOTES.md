# Calibration notes (SPEC 13.3)

Run with `pnpm calibrate` (or `pnpm calibrate <id>`). Overpass responses are cached in
`calibration/.cache` (git-ignored). Results go to `calibration/results.json` and feed the
"Compare with" dropdown in the Score tab (`apps/web/lib/realCircuits.json`).

Pass criteria: length within 2%, turn count within ±3, lap within 8% of the recent pole, score at
least 65, and not "Not feasible". When a real F1 circuit fails a rule, the rule is wrong or the
config is too strict. Fix the rule, not the circuit, and log the change here.

## How each circuit is built

- **Monaco:** 18 hand-placed waypoints routed over OSM roads, the same way a user draws a circuit.
- **Others:** OSM `highway=raceway` ways in a bbox, chained into a loop. At each junction the
  chaining takes the straightest continuation. Pit lanes are excluded by `raceway=pit_lane|pitlane`
  or by a name containing "pit".
- **Partial street circuits:** Baku, Singapore and Las Vegas are mostly mapped as ordinary streets.
  Only fragments carry `highway=raceway`, so the raceway loop is incomplete and gives far too short
  a lap. They need hand waypoints (`geometry.type: waypoints`) before their numbers mean anything.
  This is pending.
- **Melbourne:** the raceway query returned no ways in the configured bbox. It needs waypoints too.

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
5. **Only explicit `width` tags hard-fail.** With full corridor data, Monaco hard-failed on widths
   derived from `lanes x 3.5 m` (Boulevard Albert 1er, Avenue d'Ostende, Boulevard Louis II at
   "7 m"). Lane counts ignore parking lanes and the opposite carriageway, so lane-derived widths are
   now treated as estimates. They stay red, but only a tagged `width` (or a user override) under
   8 m is a hard fail.
4. **Corridor data uses bbox queries.** The spec's `around:R,polyline` Overpass filter returned
   empty results on the public servers, so every feasibility check silently ran without buildings.
   Queries are now tile-aligned bboxes clipped to R locally (`clipToCorridor`). See SPEC-DEVIATION
   in `packages/osm/src/overpassQueries.ts`.

## Results (latest run)

With full corridor and paddock data (2026-11-12; see `results.json` for every number):

| Circuit | Length (calc / official) | Turns | Lap (calc / pole) | Score | Verdict |
|---|---|---|---|---|---|
| Monaco | 3,275 / 3,337 m (−1.9%) ✓ | 17 / 19 ✓ | 67.4 / 70.3 s (−4.1%) ✓ | 50.4 ✗ | Possible with major works ✓ (not "Not feasible") |
| Miami | 5,410 / 5,412 m (−0.04%) ✓ | 16 / 19 ✓ | 88.5 / 87.2 s (+1.4%) ✓ | 75.2 ✓ | Plausible ✓ |
| Jeddah | 6,189 / 6,174 m (+0.2%) ✓ | 24 / 27 ✓ | 95.6 / 87.5 s (+9.3%) ✗ | 81.5 ✓ | Plausible ✓ |
| Baku, Singapore, Las Vegas | incomplete raceway loops | | | | need waypoints |
| Melbourne | no data | | | | needs waypoints |

Monaco is the hardest case, which is expected: the spec itself calls its pit and paddock a "legacy
exception". It scores lowest on safety (37: walls at the line, short run-off), feasibility (40:
narrow estimated widths) and pit and start (23: a 120 m start straight, no room beside the track).

## Open tuning items ([ASSUMPTION] values)

- **Jeddah lap +9%.** Its long flat-out curves are limited by the smoothed curvature of OSM
  polylines. Candidates: a higher `mu` or `clA`, or less curvature smoothing on long arcs.
- **Monaco pit/paddock sub-score (~46).** The real paddock is a temporary build (Monaco model). That
  template's penalty plus the 35-point "no site found" paddock score pulls Monaco under the
  65-point overall target. Consider giving "temporary build" a higher floor once more circuits are
  calibrated.
- **Spectacle without the corridor query.** It sits at the 40-point fallback until corridor data is
  available. Re-run the calibration once Overpass responds.
- **Pit lane lengths and time loss.** The reference values in `real_circuits.yaml` are `null` until
  checked against primary sources.
