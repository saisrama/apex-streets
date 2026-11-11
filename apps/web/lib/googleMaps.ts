"use client";
import { importLibrary, setOptions } from "@googlemaps/js-api-loader";

export const GOOGLE_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY ?? "";
export const GOOGLE_MAP_ID = process.env.NEXT_PUBLIC_GOOGLE_MAP_ID || "DEMO_MAP_ID";
export const hasGoogle = () => GOOGLE_KEY.length > 0;

let configured = false;
let failed: Error | null = null;

/** Load the Maps JS libraries we use (SPEC 3.1): maps, marker, streetView, elevation. No Drawing Library. */
export async function loadGoogle(): Promise<typeof google.maps> {
  if (!hasGoogle()) throw new Error("No Google Maps browser key configured");
  if (failed) throw failed;
  if (!configured) {
    setOptions({ key: GOOGLE_KEY, v: "weekly" });
    configured = true;
  }
  try {
    await Promise.all([importLibrary("maps"), importLibrary("marker"), importLibrary("streetView"), importLibrary("elevation")]);
  } catch (e) {
    failed = e instanceof Error ? e : new Error(String(e));
    throw failed;
  }
  return google.maps;
}
