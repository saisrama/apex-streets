import { NextResponse } from "next/server";
import { corridorRequestSchema } from "@apex/shared";
import { corridorQuery, paddockQuery, parseOverpass, roadsQuery, type OverpassResponse } from "@apex/osm";
import { clientIp, LruCache, rateLimit } from "@/lib/server/cache";

export const runtime = "nodejs";
export const maxDuration = 90;

const OVERPASS = process.env.OVERPASS_URL || "https://overpass-api.de/api/interpreter";
const MIRRORS = [OVERPASS, "https://overpass.private.coffee/api/interpreter"].filter((v, i, a) => a.indexOf(v) === i);
const cache = new LruCache<unknown>(300, 6 * 3600_000);

async function runOverpass(query: string): Promise<OverpassResponse> {
  let lastErr: unknown;
  for (const url of MIRRORS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "ApexStreets/0.1 (street-circuit planner)", accept: "application/json" },
        body: "data=" + encodeURIComponent(query),
        signal: AbortSignal.timeout(url === OVERPASS ? 50_000 : 25_000),
      });
      if (res.ok) return (await res.json()) as OverpassResponse;
      lastErr = new Error(`Overpass ${res.status}`);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

/** GET /api/overpass?kind=roads&bbox=s,w,n,e  -> routing ways for a tile block (CDN-cacheable). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  if (url.searchParams.get("kind") !== "roads") return NextResponse.json({ error: "unsupported kind" }, { status: 400 });
  const parts = (url.searchParams.get("bbox") ?? "").split(",").map(Number);
  if (parts.length !== 4 || parts.some((x) => !Number.isFinite(x))) return NextResponse.json({ error: "bad bbox" }, { status: 400 });
  const [s, w, n, e] = parts;
  if (n <= s || e <= w || n - s > 0.1 || e - w > 0.1) return NextResponse.json({ error: "bbox too large" }, { status: 400 });
  const key = `roads:${parts.map((x) => x.toFixed(4)).join(",")}`;
  let data = cache.get(key);
  if (!data) {
    if (!rateLimit(clientIp(req), 30)) return NextResponse.json({ error: "rate limited" }, { status: 429 });
    try {
      const json = await runOverpass(roadsQuery({ s, w, n, e }));
      const parsed = parseOverpass(json);
      data = { ways: parsed.ways };
      cache.set(key, data);
    } catch (err) {
      return NextResponse.json({ error: `Overpass unavailable: ${String(err)}` }, { status: 502 });
    }
  }
  return NextResponse.json(data, { headers: { "cache-control": "public, s-maxage=86400, stale-while-revalidate=604800" } });
}

/** POST /api/overpass {kind: corridor|paddock, path, radiusM} -> typed features. One query per analysis step. */
export async function POST(req: Request) {
  const body = corridorRequestSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const { kind, path, radiusM } = body.data;
  const key = `${kind}:${radiusM}:${path.map(([a, b]) => `${a.toFixed(4)},${b.toFixed(4)}`).join(";")}`;
  let data = cache.get(key);
  if (!data) {
    if (!rateLimit(clientIp(req), 12)) return NextResponse.json({ error: "rate limited" }, { status: 429 });
    try {
      const q = kind === "corridor" ? corridorQuery(path, radiusM) : paddockQuery(path, radiusM);
      const parsed = parseOverpass(await runOverpass(q));
      data = { ways: parsed.ways.map(({ id, tags, geometry }) => ({ id, tags, geometry })), nodes: parsed.nodes };
      cache.set(key, data);
    } catch (err) {
      return NextResponse.json({ error: `Overpass unavailable: ${String(err)}` }, { status: 502 });
    }
  }
  return NextResponse.json(data);
}
