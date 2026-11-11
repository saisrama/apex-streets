import type { LngLat } from "@apex/shared";

export interface RouteLeg {
  ok: boolean;
  path: LngLat[];
  lengthM: number;
}

export interface RouteResult {
  polyline: LngLat[];
  wayIds: number[];
  legs: RouteLeg[];
  ok: boolean;
  closed: boolean;
  geometrySource: "osm" | "google";
}

/** SPEC 4.1: swappable road provider. */
export interface RoadProvider {
  route(waypoints: LngLat[], opts: { closeLoop: boolean }): Promise<RouteResult>;
}

export interface ElevationProvider {
  sample(points: LngLat[]): Promise<number[]>;
}

export interface FeatureProvider {
  corridor(path: LngLat[], radiusM: number): Promise<import("@apex/shared").OsmFeatures>;
}

export interface CoverageProvider {
  scan(path: LngLat[], stepM: number): Promise<boolean[]>;
}
