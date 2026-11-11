/// <reference lib="webworker" />
import * as Comlink from "comlink";
import { analyse, elevationSamplePoints, samplePath } from "@apex/engine";
import type { AnalyseInput } from "@apex/shared";

/** The engine runs off the main thread so analysis updates live while drawing (SPEC 0 rule 2). */
const api = {
  analyse(input: AnalyseInput) {
    return analyse(input);
  },
  elevationSamplePoints(centerline: AnalyseInput["centerline"], closed: boolean, stepM: number) {
    return elevationSamplePoints(centerline, closed, stepM);
  },
  samplePath(path: AnalyseInput["centerline"], closed: boolean, stepM: number) {
    return samplePath(path, closed, stepM);
  },
};

export type EngineApi = typeof api;
Comlink.expose(api);
