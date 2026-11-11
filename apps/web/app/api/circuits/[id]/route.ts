import { NextResponse } from "next/server";
import { newCircuitSchema } from "@apex/shared";
import { getCircuit, hasDb, updateCircuit } from "@/lib/server/db";
import { decodeShareId } from "@/lib/circuitState";

export const runtime = "nodejs";

/** GET /api/circuits/:id */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const encoded = decodeShareId(id);
  if (encoded) return NextResponse.json(encoded);
  if (!hasDb()) return NextResponse.json({ error: "not found" }, { status: 404 });
  const c = await getCircuit(id);
  return c ? NextResponse.json(c) : NextResponse.json({ error: "not found" }, { status: 404 });
}

/** PUT /api/circuits/:id with header x-edit-token */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!hasDb()) return NextResponse.json({ error: "persistence not configured" }, { status: 501 });
  const { id } = await ctx.params;
  const token = req.headers.get("x-edit-token") ?? "";
  const body = newCircuitSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "invalid circuit" }, { status: 400 });
  const r = await updateCircuit(id, token, body.data);
  if (r === null) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (r === "forbidden") return NextResponse.json({ error: "bad edit token" }, { status: 403 });
  return NextResponse.json(r);
}
