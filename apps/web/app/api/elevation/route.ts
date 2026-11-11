import { NextResponse } from "next/server";
import { elevationRequestSchema, type LngLat } from "@apex/shared";
import { clientIp, rateLimit } from "@/lib/server/cache";

export const runtime = "nodejs";
export const maxDuration = 60;

const KEY = process.env.GOOGLE_MAPS_SERVER_KEY ?? "";

// SPEC-DEVIATION: the spec assumes a 512-location batch for Google Elevation. URL length limits
// (16 kB) make 256 a safer batch with plain lat,lng lists, so we use 256.
const GOOGLE_BATCH = 256;
// SPEC-DEVIATION: with no server key we fall back to Open-Meteo's free elevation API (100 per call)
// so the app still works without a Google account. Results are not persisted either way.
const OPEN_METEO_BATCH = 100;

async function google(points: LngLat[]): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < points.length; i += GOOGLE_BATCH) {
    const chunk = points.slice(i, i + GOOGLE_BATCH);
    const locs = chunk.map(([lng, lat]) => `${lat.toFixed(6)},${lng.toFixed(6)}`).join("|");
    const res = await fetch(`https://maps.googleapis.com/maps/api/elevation/json?locations=${encodeURIComponent(locs)}&key=${KEY}`);
    const data = (await res.json()) as { status: string; results: { elevation: number }[] };
    if (data.status !== "OK") throw new Error(`Google Elevation: ${data.status}`);
    out.push(...data.results.map((r) => r.elevation));
  }
  return out;
}

async function openMeteo(points: LngLat[]): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < points.length; i += OPEN_METEO_BATCH) {
    const chunk = points.slice(i, i + OPEN_METEO_BATCH);
    const lat = chunk.map((p) => p[1].toFixed(5)).join(",");
    const lon = chunk.map((p) => p[0].toFixed(5)).join(",");
    const res = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lon}`);
    if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
    const data = (await res.json()) as { elevation: number[] };
    out.push(...data.elevation);
  }
  return out;
}

/** POST /api/elevation {points} -> {values, source}. Server-side so the server key stays private. */
export async function POST(req: Request) {
  if (!rateLimit(clientIp(req), 20)) return NextResponse.json({ error: "rate limited" }, { status: 429 });
  const body = elevationRequestSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const pts = body.data.points as LngLat[];
  try {
    if (KEY) return NextResponse.json({ values: await google(pts), source: "Google Elevation API" });
    return NextResponse.json({ values: await openMeteo(pts), source: "Open-Meteo (Copernicus DEM)" });
  } catch (err) {
    if (KEY) {
      try {
        return NextResponse.json({ values: await openMeteo(pts), source: "Open-Meteo (fallback)" });
      } catch {
        /* fall through */
      }
    }
    return NextResponse.json({ error: String(err) }, { status: 502 });
  }
}
