import { z } from "zod";

export const lngLatSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

export const overridesSchema = z.object({
  widthBySection: z.array(z.object({ s0: z.number(), s1: z.number(), m: z.number().positive().max(60) })).optional(),
  surfaceBySection: z.array(z.object({ s0: z.number(), s1: z.number(), surface: z.string().max(40) })).optional(),
});

/** SPEC Section 12. Only user-authored data plus our own derived numbers. Never routed or Google geometry. */
export const storedCircuitSchema = z.object({
  id: z.string().max(64),
  name: z.string().min(1).max(120),
  createdAt: z.string(),
  ownerId: z.string().optional(),
  waypoints: z.array(lngLatSchema).max(400),
  closed: z.boolean(),
  direction: z.enum(["cw", "ccw"]),
  startFinishS: z.number().nonnegative(),
  overrides: overridesSchema,
  pitChoice: z.object({ candidateIndex: z.number().int().nonnegative(), side: z.enum(["left", "right"]) }).optional(),
  geometrySource: z.enum(["osm", "google"]),
  result: z
    .object({
      lengthM: z.number(),
      turns: z.number(),
      score: z.number(),
      subscores: z.record(z.string(), z.number()),
      grade: z.string(),
      verdict: z.string(),
    })
    .optional(),
  engineVersion: z.string(),
});
export type StoredCircuit = z.infer<typeof storedCircuitSchema>;

export const newCircuitSchema = storedCircuitSchema.omit({ id: true, createdAt: true });
export type NewCircuit = z.infer<typeof newCircuitSchema>;

export const elevationRequestSchema = z.object({ points: z.array(lngLatSchema).min(1).max(2000) });
export const corridorRequestSchema = z.object({
  path: z.array(lngLatSchema).min(2).max(4000),
  radiusM: z.number().min(10).max(800),
  kind: z.enum(["corridor", "paddock"]),
});
