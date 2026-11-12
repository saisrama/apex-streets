/**
 * Apex Streets: every threshold lives here (SPEC Section 0, rule 3).
 *
 * Provenance tags (SPEC Section 2):
 *   [REG]        FIA documents or Sporting Regulations (verify against current edition)
 *   [PRESS]      reputable motorsport press / official F1 site, not the primary document
 *   [VENDOR]     Google or OSM documentation
 *   [ASSUMPTION] engineering heuristic, needs calibration (SPEC Section 13)
 *   [DERIVED]    computed from other constants in this file
 */

const teams = 11; // [PRESS] 11 teams / 22 cars from 2026 (Cadillac added)
const boxSpacingM = 15; // [PRESS] Monaco ~16 m, Zandvoort ~14 m (tightest)
const laneMarginM = 40; // [ASSUMPTION] extra lane before first and after last box
const gridSlotSpacingM = 8; // [PRESS] 8 m for F1

export const defaultConfig = {
  engineVersion: "1.0.0",

  geometry: {
    resampleDsM: 5, // [ASSUMPTION] Section 5.1 step 2
    smoothSigmaM: 8, // [ASSUMPTION] Section 5.1 step 3, Gaussian position smoothing
    curvatureSmoothSigmaM: 10, // [ASSUMPTION] extra curvature smoothing to resist routing jitter (fuzz test)
    straightSmoothSigmaM: 20, // [ASSUMPTION] heavier smoothing used only for the straight test (noise robustness)
    cornerEnterKappa: 1 / 400, // [ASSUMPTION] Section 5.1 step 5
    cornerExitKappa: 1 / 800, // [ASSUMPTION]
    hysteresisRunM: 15, // [ASSUMPTION] sustained distance for enter/leave
    straightKappa: 1 / 1000, // [ASSUMPTION] safe against smoothing noise (sagitta check, Section 5.3)
    straightMinM: 100, // [ASSUMPTION]
    cornerBoundaryPeakFraction: 0.5, // [ASSUMPTION] refine corner edges to where |kappa| = 50% of corner peak
    headingWindowM: 50, // [ASSUMPTION] heading change measured up to 50 m beyond the corner edges
    countedTurnMinDeg: 20, // [ASSUMPTION] Section 5.1 step 7
    countedTurnMaxRadiusM: 150, // [ASSUMPTION]
    minRadiusPercentile: 0.1, // [ASSUMPTION] 10th percentile of r resists noise
    hairpinMinDeg: 120, // [ASSUMPTION]
    slowCornerMaxKph: 100, // [ASSUMPTION]
    fastCornerMinKph: 200, // [ASSUMPTION]
    chicaneMaxGapM: 60, // [ASSUMPTION]
    chicaneMaxDeg: 100, // [ASSUMPTION]
    nameSearchRadiusM: 40, // [ASSUMPTION] nearest OSM street for auto-naming
  },

  elevation: {
    sampleStepM: 10, // [ASSUMPTION] Section 4.5
    smoothWindowM: 30, // [ASSUMPTION] Section 4.5
    batchSize: 512, // [ASSUMPTION] verify in Google Elevation docs
    crestMinPrecedingGradientPct: 2, // [ASSUMPTION] Section 5.4
    crestMinCurvature: 1 / 3000, // [ASSUMPTION] |z''| above this counts as a crest (1/m)
    blindCrestMaxRadiusM: 1500, // [ASSUMPTION] vertical-curve radius under this is "blind"
  },

  car: {
    mu: 1.6, // [ASSUMPTION] Section 6.1
    rho: 1.2, // [ASSUMPTION] air density kg/m^3
    clA: 4.0, // [ASSUMPTION] downforce coefficient x area, m^2
    cdA: 1.1, // [ASSUMPTION] drag coefficient x area, m^2
    massKg: 800, // [ASSUMPTION]
    g: 9.81, // physical constant
    vCapMs: 100, // [ASSUMPTION] 360 km/h
    aTractionMs2: 15, // [ASSUMPTION]
    powerW: 750_000, // [ASSUMPTION]
    aBrakeMs2: 40, // [ASSUMPTION] ~4.1 g, constant in v1
    lengthM: 5.5, // [ASSUMPTION] Section 7.1
    widthM: 2.0, // [ASSUMPTION]
    hairpinClearanceM: 2.0, // [ASSUMPTION] clearance factor at hairpin apex
    minTurnRadiusM: 8, // [ASSUMPTION] under this a car cannot physically turn
  },

  circuit: {
    lengthMinM: 3300, // [PRESS] 3.5 km Grade 1 guidance, Monaco (~3.3 km) street exception
    lengthMaxM: 7000, // [PRESS]
    lengthHardMinM: 3000, // [ASSUMPTION] Section 9.3 verdict gate
    lengthHardMaxM: 7500, // [ASSUMPTION] Section 9.3 verdict gate
    longestStraightMaxM: 2000, // [PRESS]
    minTrackWidthM: 12, // [PRESS] new permanent circuits; street tracks get an exception
    hardFailWidthM: 8, // [ASSUMPTION] Section 9.3: width under 8 m anywhere is not feasible
  },

  width: {
    laneWidthM: 3.5, // [ASSUMPTION] lanes x 3.5 m
    // [ASSUMPTION] default asphalt width per OSM highway class (confidence: low)
    defaultsByHighway: {
      motorway: 14,
      trunk: 14,
      primary: 10.5,
      secondary: 8.75,
      tertiary: 7,
      residential: 6,
      service: 4,
      raceway: 12,
      unclassified: 6,
      living_street: 5,
      pedestrian: 6,
      road: 6,
      motorway_link: 7,
      trunk_link: 7,
      primary_link: 7,
      secondary_link: 6,
      tertiary_link: 6,
    } as Record<string, number>,
    fallbackDefaultM: 6, // [ASSUMPTION] unknown highway class
    greenMinM: 12, // [PRESS]
    amberMinM: 10, // [ASSUMPTION] 10-12 m needs a street-circuit dispensation (Monaco-class)
    maxChangePer50M: 2, // [ASSUMPTION] Section 7.1 width change rate
    corridorWideningM: 16, // [ASSUMPTION] corridor >= 16 m makes widening plausible
    rayStepM: 10, // [ASSUMPTION] ray cast every 10 m
    rayMaxM: 60, // [ASSUMPTION] max ray distance
    matchRoadMaxM: 15, // [ASSUMPTION] centerline sample to OSM road matching distance
  },

  feasibility: {
    railProximityM: 3, // [ASSUMPTION] tram/rail within 3 m of the centerline
    pointHazardRadiusM: 6, // [ASSUMPTION] nodes (level crossings, calming, signals) on the path
    gradientAmberPct: 10, // [ASSUMPTION]
    gradientRedPct: 14, // [ASSUMPTION]
    arterialShareAmber: 0.4, // [ASSUMPTION]
    poiOnRouteM: 30, // [ASSUMPTION] hospital/school/fuel "directly on the route"
    busStopM: 15, // [ASSUMPTION]
    spectatorRadiusM: 60, // [ASSUMPTION]
    barrierSetbackEachSideM: 1.5, // [ASSUMPTION] asphalt + 2 x 1.5 m
    riskGreenMax: 0.5, // [ASSUMPTION] Section 7.2
    riskAmberMax: 1.0, // [ASSUMPTION]
    impactAngleAmberDeg: 20, // [ASSUMPTION]
    runoffRayMaxM: 300, // [ASSUMPTION]
    streetViewAmber: 0.9, // [ASSUMPTION]
    streetViewRed: 0.6, // [ASSUMPTION]
    secondaryRoadClasses: ["service", "pedestrian", "living_street", "track"],
    arterialClasses: ["primary", "trunk", "motorway", "primary_link", "trunk_link", "motorway_link"],
  },

  pit: {
    teams,
    boxSpacingM,
    boxSpacingMinM: 14, // [PRESS] Zandvoort
    boxSpacingComfortM: 16, // [PRESS] Monaco
    garageFrontageM: teams * boxSpacingM, // [DERIVED] 165 m
    pitLaneMinWidthM: 12, // [PRESS] track edge to garage face
    fastLaneMaxWidthM: 3.5, // [REG] 2022 Sporting Regs Art. 34.4
    pitWallM: 1, // [ASSUMPTION]
    garageDepthM: 11, // [ASSUMPTION]
    serviceRoadM: 4, // [ASSUMPTION]
    get lateralCorridorNeededM() {
      return this.pitLaneMinWidthM + this.pitWallM + this.garageDepthM + this.serviceRoadM; // [DERIVED] ~28 m
    },
    laneMarginM,
    get laneLengthMinM() {
      return this.garageFrontageM + 2 * this.laneMarginM; // [DERIVED] 245 m
    },
    laneLengthComfortM: 350, // [ASSUMPTION]
    pitSpeedKph: 80, // [REG] Art. 34.7
    pitSpeedReducedKph: 60, // [PRESS] narrow pit lanes
    entryDecelSafetyFactor: 1.5, // [ASSUMPTION] Section 8.5 step 3
    exitAccelMs2: 12, // [ASSUMPTION]
    exitMergeMinM: 150, // [ASSUMPTION]
    gradientAmberPct: 3, // [ASSUMPTION]
    gradientRedPct: 5, // [ASSUMPTION]
    stationarySeconds: 2.5, // [ASSUMPTION]
    windowStepM: 10, // [ASSUMPTION] Section 8.5 step 2
    gentleKappa: 1 / 1500, // [ASSUMPTION] gently curved sections count as candidates
    strategyFullMarksLossS: 22, // [ASSUMPTION] calibrate
    strategyZeroMarksLossS: 35, // [ASSUMPTION] calibrate
    templatePenalty: {
      "straight-side": 0,
      "corner-exit-branch": 5,
      "outside-merge": 12,
      "monaco-separated": 25,
    } as Record<string, number>, // [ASSUMPTION]
    maxCandidates: 6, // [ASSUMPTION]
  },

  grid: {
    get gridSlots() {
      return teams * 2; // [DERIVED] 22
    },
    gridSlotSpacingM, // [PRESS]
    gridWidthM: 15, // [PRESS] held through the first corner
    gridWidthRedM: 12, // [ASSUMPTION]
    startToT1PreferredM: 250, // [PRESS] "preferably" at least 250 m
    amberMinM: 300, // [ASSUMPTION] Section 8.4 step 3
    t1MinDeg: 45, // [PRESS, lower confidence]
    t1MaxRadiusM: 300, // [PRESS, lower confidence]
  },

  paddock: {
    compoundMinM2: 25_000, // [ASSUMPTION] calibrate
    maxDistFromPitM: 400, // [ASSUMPTION]
    maxSlopePct: 2, // [ASSUMPTION] Las Vegas raised a 25 ft slope to a plinth
    searchRadiusM: 600, // [ASSUMPTION] Section 8.6
    unionGapM: 8, // [ASSUMPTION] touching candidates are one site
    largeBuildingM2: 8000, // [ASSUMPTION] "large building footprints"
    medicalMaxDistM: 1500, // [ASSUMPTION] medical centre / hospital near the pit lane
  },

  score: {
    weights: {
      racing: 22,
      challenge: 12,
      spectacle: 12,
      safety: 18,
      feasibility: 14,
      pitStart: 14,
      spectators: 8,
    },
    overtakeStraightMinM: 500, // [ASSUMPTION]
    overtakeBrakeWindowM: 150, // [ASSUMPTION]
    lapTimeFullMinS: 85, // [ASSUMPTION]
    lapTimeFullMaxS: 110, // [ASSUMPTION]
    lapTimeZeroMinS: 70, // [ASSUMPTION]
    lapTimeZeroMaxS: 130, // [ASSUMPTION]
    cornerCountFullMin: 14, // [ASSUMPTION]
    cornerCountFullMax: 22, // [ASSUMPTION]
    wallCloseM: 2, // [ASSUMPTION]
    elevationRangeFullM: 40, // [ASSUMPTION]
    spectacleFullPerKm: 3, // [ASSUMPTION]
    feasibilityRedPenalty: 12, // [ASSUMPTION]
    feasibilityAmberPenalty: 4, // [ASSUMPTION]
    gradeA: 85,
    gradeB: 70,
    gradeC: 55,
    gradeD: 40,
    majorWorksRedCount: 3, // [ASSUMPTION] Section 9.3
    majorWorksPitScore: 40, // [ASSUMPTION]
    spectatorAreaFullM2PerKm: 40_000, // [ASSUMPTION]
  },

  drive: {
    playbackStepM: 12, // [ASSUMPTION] Section 11.1
    coverageStepM: 25, // [ASSUMPTION]
    coverageRadiusM: 30, // [VENDOR]
    coverageConcurrency: 6, // [ASSUMPTION]
    sessionLookupCap: 800, // [ASSUMPTION] Section 15 cost guard (a full-lap preload uses up to maxFramesPerLap)
    preloadAhead: 10, // [ASSUMPTION]
    cinematicHopsPerSecond: 5, // [ASSUMPTION] 4-6 hops per second
    maxFramesPerLap: 250, // [ASSUMPTION] panoramas resolved before a drive starts (cost guard)
    panoSettleMs: 350, // [ASSUMPTION] extra time for a panorama's imagery to draw after it loads
    panoMaxWaitMs: 2500, // [ASSUMPTION] give up waiting for a panorama after this long
    minDwellMs: 250, // [ASSUMPTION] minimum time each panorama stays on screen
    gearBandsKph: [0, 80, 120, 155, 190, 225, 260, 295], // [ASSUMPTION] gear 1..8 lower bounds
  },

  routing: {
    tileSizeDeg: 0.009, // [ASSUMPTION] ~1 km tiles
    initialTileRadius: 1, // [ASSUMPTION] 3x3 tiles = ~3 km box around first click
    corridorRadiusM: 120, // [ASSUMPTION] Section 4.3
    googleSnapMaxPoints: 100, // [VENDOR]
    googleSnapMaxGapM: 300, // [VENDOR]
    googleSnapOverlap: 5, // [ASSUMPTION]
  },
};

export type ApexConfig = typeof defaultConfig;

/** Deep-merge a partial config override (used by tests and calibration). */
export function withConfig(overrides: DeepPartial<ApexConfig> = {}): ApexConfig {
  return deepMerge(defaultConfig, overrides) as ApexConfig;
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

function deepMerge(base: unknown, over: unknown): unknown {
  if (over === undefined) return base;
  if (typeof base !== "object" || base === null || Array.isArray(base)) return over;
  if (typeof over !== "object" || over === null) return over;
  const out: Record<string, unknown> = {};
  // copy own property descriptors so getters keep working
  for (const key of Object.keys(base as object)) {
    const desc = Object.getOwnPropertyDescriptor(base, key)!;
    if (desc.get) Object.defineProperty(out, key, { ...desc, enumerable: true });
    else out[key] = (base as Record<string, unknown>)[key];
  }
  for (const [k, v] of Object.entries(over as object)) {
    const desc = Object.getOwnPropertyDescriptor(out, k);
    if (desc?.get) continue;
    out[k] = deepMerge((base as Record<string, unknown>)[k], v);
  }
  return out;
}
