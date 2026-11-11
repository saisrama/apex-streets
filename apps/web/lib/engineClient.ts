"use client";
import * as Comlink from "comlink";
import { analyse, elevationSamplePoints, samplePath } from "@apex/engine";
import type { EngineApi } from "./engine.worker";

let remote: Comlink.Remote<EngineApi> | null = null;

/** Comlink wrapper around the engine Web Worker, with a main-thread fallback. */
export function engine(): Comlink.Remote<EngineApi> | EngineApi {
  if (typeof window === "undefined" || typeof Worker === "undefined") return local;
  if (!remote) {
    try {
      const w = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
      remote = Comlink.wrap<EngineApi>(w);
    } catch {
      return local;
    }
  }
  return remote;
}

const local: EngineApi = {
  analyse,
  elevationSamplePoints: (c, closed, step) => elevationSamplePoints(c, closed, step),
  samplePath: (p, closed, step) => samplePath(p, closed, step),
};
