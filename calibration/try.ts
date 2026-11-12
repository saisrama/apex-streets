// scratch: route waypoints for a circuit and print headline numbers (not committed)
import fs from "node:fs";
import { analyse } from "@apex/engine";
import { parseOverpass, RoadGraph } from "@apex/osm";
const [id, dir, wpJson] = process.argv.slice(2);
const roads = parseOverpass(JSON.parse(fs.readFileSync(`.cache/${id}-roads.json`, "utf8")));
if (fs.existsSync(`.cache/${id}-raceway.json`)) roads.ways.push(...parseOverpass(JSON.parse(fs.readFileSync(`.cache/${id}-raceway.json`, "utf8"))).ways.filter((w) => !/pit/i.test(`${w.tags.name ?? ""} ${w.tags["name:en"] ?? ""}`) && !["pit_lane", "pitlane"].includes(w.tags.raceway ?? "")));
const g = new RoadGraph();
g.addWays(roads.ways);
const wps = JSON.parse(wpJson);
const r = g.route(wps, { closeLoop: true });
console.log("ok", r.ok, "legs", r.legs.map((l, i) => `${i + 1}:${Math.round(l.lengthM)}`).join(" "));
const res = analyse({ centerline: r.polyline, closed: true, direction: dir as "cw" | "ccw", features: { ways: roads.ways, nodes: [] } });
console.log("len", Math.round(res.geometry.lengthM), "turns", res.geometry.turnCount, "lap", res.speed.lapTimeS.toFixed(1), "longest", Math.round(res.geometry.longestStraightM));
const at = (s: number) => res.path[Math.round(s / res.geometry.sampleDs) % res.path.length].map((v) => v.toFixed(5)).join(",");
const sx = res.checks.filter((c) => c.id === "road.uTurn" || c.id === "road.selfCrossing");
console.log(sx.length, "issues");
for (const c of sx.slice(0, 8)) console.log(" ", c.id, c.sCoverage.map(([a]) => at(a + 10)).join("  x  "));
// svg for visual check
const xs = r.polyline.map((p) => p[0]);
const ys = r.polyline.map((p) => p[1]);
const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
const k = 800 / Math.max(x1 - x0, y1 - y0);
const P = (p: number[]) => `${((p[0] - x0) * k + 10).toFixed(1)},${((y1 - p[1]) * k + 10).toFixed(1)}`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="820" height="820"><rect width="100%" height="100%" fill="white"/>${r.legs.map((l, i) => `<polyline fill="none" stroke="hsl(${(i * 47) % 360},80%,45%)" stroke-width="3" points="${l.path.map(P).join(" ")}"/>`).join("")}${wps.map((w: number[], i: number) => `<text x="${P(w).split(",")[0]}" y="${P(w).split(",")[1]}" font-size="14">${i + 1}</text>`).join("")}</svg>`;
fs.writeFileSync(`.cache/${id}.svg`, svg);
for (const c of res.geometry.corners) console.log(" T" + c.number, c.class, Math.round(c.headingChangeDeg) + c.direction, "r" + Math.round(c.minRadiusM), Math.round(c.apexSpeedKph) + "kph", "s" + Math.round(c.apexS), c.streetName ?? "");
