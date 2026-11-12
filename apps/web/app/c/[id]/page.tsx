import { notFound } from "next/navigation";
import Builder from "@/components/Builder";
import { decodeShareId } from "@/lib/circuitState";
import { getCircuit, hasDb } from "@/lib/server/db";

export const dynamic = "force-dynamic";

/** Shared circuit: loads the waypoints and re-runs everything (SPEC 12). */
export default async function SharedCircuit({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const circuit = decodeShareId(id) ?? (hasDb() ? await getCircuit(id).catch(() => null) : null);
  if (!circuit) notFound();
  return <Builder initial={circuit} sharedId={id} />;
}
