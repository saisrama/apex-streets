/** [lng, lat] in WGS84 degrees. */
export type LngLat = [number, number];
/** Local metres [x east, y north]. */
export type XY = [number, number];

export type Severity = "green" | "amber" | "red";
export type Confidence = "high" | "medium" | "low";

export interface Check {
  id: string;
  category: "circuit" | "road" | "safety" | "logistics" | "pit" | "grid" | "coverage";
  severity: Severity;
  /** arc-length ranges [s0, s1] in metres from the start/finish line. */
  sCoverage: [number, number][];
  message: string;
  confidence: Confidence;
  source: string;
  hardFail?: boolean;
  /** true when the result came from a user override. */
  userOverride?: boolean;
}

/* ---------------- OSM features ---------------- */

export interface OsmWay {
  id: number;
  tags: Record<string, string>;
  geometry: LngLat[];
}
export interface OsmNode {
  id: number;
  tags: Record<string, string>;
  lngLat: LngLat;
}
export interface OsmFeatures {
  ways: OsmWay[];
  nodes: OsmNode[];
}

/* ---------------- Engine input ---------------- */

export interface WidthOverride {
  s0: number;
  s1: number;
  m: number;
}
export interface SurfaceOverride {
  s0: number;
  s1: number;
  surface: string;
}
export interface Overrides {
  widthBySection?: WidthOverride[];
  surfaceBySection?: SurfaceOverride[];
}

export interface ElevationInput {
  /** spacing of the samples in metres, measured along the raw centerline */
  stepM: number;
  values: number[];
}

export interface AnalyseInput {
  centerline: LngLat[];
  closed: boolean;
  direction?: "cw" | "ccw" | "as-drawn";
  /** arc-length of the start/finish line on the analysed path; default: middle of the longest straight. */
  startFinishS?: number;
  elevation?: ElevationInput;
  features?: OsmFeatures;
  paddockFeatures?: OsmFeatures;
  overrides?: Overrides;
  /** street view coverage flags sampled every `coverageStepM` metres (drive mode only). */
  coverage?: { stepM: number; flags: boolean[] };
  pitCandidateIndex?: number;
}

/* ---------------- Engine output ---------------- */

export type CornerClass = "hairpin" | "slow" | "medium" | "fast" | "chicane";

export interface Corner {
  index: number;
  /** turn number, null for kinks */
  number: number | null;
  name: string;
  streetName?: string;
  direction: "L" | "R";
  headingChangeDeg: number;
  minRadiusM: number;
  apexS: number;
  entryS: number;
  exitS: number;
  lengthM: number;
  apexSpeedKph: number;
  class: CornerClass;
  counted: boolean;
  complexId?: number;
  apexLngLat: LngLat;
}

export interface Straight {
  s0: number;
  s1: number;
  lengthM: number;
}

export interface Crest {
  s: number;
  elevationM: number;
  radiusM: number;
  blind: boolean;
}

export interface ElevationStats {
  available: boolean;
  minM: number;
  maxM: number;
  totalClimbM: number;
  maxGradientPct: number;
  crests: Crest[];
}

export interface AnalysisGeometry {
  lengthM: number;
  corners: Corner[];
  straights: Straight[];
  kinks: Corner[];
  turnCount: number;
  leftRightCounts: { L: number; R: number };
  longestStraightM: number;
  meanSpeedEstimate: number;
  elevation: ElevationStats;
  sampleDs: number;
  s: number[];
  kappa: number[];
}

export interface SpeedProfile {
  ds: number;
  s: number[];
  vMs: number[];
  lapTimeS: number;
  topSpeedKph: number;
  minSpeedKph: number;
  meanSpeedKph: number;
}

export type PitTemplate = "straight-side" | "corner-exit-branch" | "outside-merge" | "monaco-separated";

export interface Polygon {
  /** outer ring, closed, [lng, lat] */
  ring: LngLat[];
}

export interface PaddockSite {
  centroid: LngLat;
  ring: LngLat[];
  areaM2: number;
  distanceM: number;
  slopePct: number | null;
  acrossTrack: boolean;
  availability: "public-likely" | "private-likely" | "unknown";
  kinds: string[];
  score: number;
  confidence: Confidence;
}

export interface GridCheck {
  straightS0: number;
  straightS1: number;
  startLineS: number;
  gridLengthM: number;
  requiredM: number;
  availableM: number;
  minWidthM: number;
  t1: { number: number | null; headingChangeDeg: number; minRadiusM: number; ok: boolean; note: string } | null;
  poleSide: "left" | "right";
  checks: Check[];
  score: number;
}

export interface PitTimeLoss {
  totalLengthM: number;
  laneOnlyLossS: number;
  stationaryS: number;
  accelDecelS: number;
  totalS: number;
  savingIfRaisedS: number;
}

export interface PitComplex {
  side: "left" | "right";
  straight: { s0: number; s1: number };
  template: PitTemplate;
  entry: { sc1: number; entryLine: number; roadPolyline: LngLat[] };
  lane: {
    s0: number;
    s1: number;
    lengthM: number;
    fastLaneWidthM: number;
    workingLaneWidthM: number;
    wallOffsetM: number;
    polyline: LngLat[];
    freeWidthM: number;
  };
  boxes: { team: number; s: number; centre: LngLat }[];
  exit: { exitLine: number; sc2: number; roadPolyline: LngLat[]; mergeLengthM: number };
  speedLimitLines: { entryS: number; exitS: number };
  garageFootprint: Polygon;
  pitBuildingFootprint?: Polygon;
  speedLimitKph: 80 | 60;
  paddock: PaddockSite | null;
  grid: GridCheck;
  timeLoss: PitTimeLoss;
  checks: Check[];
  score: number;
}

export interface SubScores {
  racing: number;
  challenge: number;
  spectacle: number;
  safety: number;
  feasibility: number;
  pitStart: number;
  spectators: number;
}

export type Verdict = "Not feasible" | "Possible with major works" | "Plausible";
export type Grade = "A" | "B" | "C" | "D" | "F";

export interface Note {
  text: string;
  impact: number;
  s: [number, number];
  severity: Severity;
}

export interface ScoreResult {
  subscores: SubScores;
  total: number;
  grade: Grade;
  verdict: Verdict;
  hardFails: string[];
  notes: Note[];
  overtakingZones: { s0: number; s1: number; cornerNumber: number | null }[];
}

export interface Sample {
  s: number;
  lngLat: LngLat;
  widthM: number;
  widthConfidence: Confidence;
  widthSource: string;
  corridorM: number;
  leftFreeM: number;
  rightFreeM: number;
  roadName?: string;
  highway?: string;
  severity: Severity;
}

export interface AnalysisResult {
  engineVersion: string;
  closed: boolean;
  /** analysed path, rotated so s=0 is the start/finish line, in [lng, lat] at sampleDs */
  path: LngLat[];
  startFinishS: number;
  geometry: AnalysisGeometry;
  speed: SpeedProfile;
  elevationProfile: { s: number[]; z: number[] } | null;
  samples: Sample[];
  checks: Check[];
  pitCandidates: PitComplex[];
  pitNone: string | null;
  score: ScoreResult;
  timingsMs: Record<string, number>;
}
