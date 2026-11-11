import { NextResponse } from "next/server";
import { newCircuitSchema } from "@apex/shared";
import { createCircuit, hasDb } from "@/lib/server/db";
import { clientIp, rateLimit } from "@/lib/server/cache";

export const runtime = "nodejs";

/** POST /api/circuits -> {id, editToken}. 501 when no DATABASE_URL (client falls back to URL-encoded share). */
export async function POST(req: Request) {
  if (!hasDb()) return NextResponse.json({ error: "persistence not configured" }, { status: 501 });
  if (!rateLimit(clientIp(req), 10)) return NextResponse.json({ error: "rate limited" }, { status: 429 });
  const body = newCircuitSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "invalid circuit", issues: body.error.issues.slice(0, 5) }, { status: 400 });
  if (body.data.geometrySource === "google") {
    // SPEC 4.4: google-derived geometry is re-derived on load, never stored. Waypoints are user clicks, so they are fine.
  }
  const { id, editToken } = await createCircuit(body.data);
  return NextResponse.json({ id, editToken }, { status: 201 });
}
