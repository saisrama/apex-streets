/**
 * PROVIDER TERMS (SPEC 4.4) - re-read before launch; the author is not a lawyer.
 *
 * Google Maps Platform Terms of Service:      https://cloud.google.com/maps-platform/terms
 * Google Maps Platform Service Specific Terms: https://cloud.google.com/maps-platform/terms/maps-service-terms
 * OpenStreetMap licence / attribution:        https://www.openstreetmap.org/copyright
 * Overpass API usage policy:                  https://dev.overpass-api.de/overpass-doc/en/preface/commons.html
 * OSM tile usage policy (Leaflet fallback):   https://operations.osmfoundation.org/policies/tiles/
 * Open-Meteo elevation API terms:             https://open-meteo.com/en/terms
 *
 * Rules enforced in code review:
 *  - Persist only user waypoints, our computed numbers/labels, and OSM-derived data.
 *  - Never persist Google-returned lat/lng beyond the temporary cache window, Street View pano IDs,
 *    or Places content.
 *  - Google Roads content must not be shown on a non-Google map: the Google snap fallback is only
 *    used when the Google map is active, and such circuits are marked geometrySource "google" and
 *    re-derived on load instead of stored.
 *  - Always show the Google map when showing Google-derived content.
 *  - Always show "(c) OpenStreetMap contributors".
 */
export const PROVIDER_TERMS_REVIEWED = "2026-11-12";
