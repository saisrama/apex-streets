import fs from "node:fs";
import { parseOverpass, RoadGraph } from "@apex/osm";
const roads = parseOverpass(JSON.parse(fs.readFileSync(`.cache/singapore-roads.json`, "utf8")));
const rw = parseOverpass(JSON.parse(fs.readFileSync(`.cache/singapore-raceway.json`, "utf8"))).ways;
for (const w of rw) console.log(w.id, w.tags.name, w.tags.raceway, w.geometry.length, w.nodeIds?.length);
roads.ways.push(...rw.filter((w) => w.tags.name !== "Pit Lane"));
const g = new RoadGraph(); g.addWays(roads.ways);
for (const p of [[103.863, 1.293], [103.86295, 1.2916]] as [number, number][]) {
  const s = g.snap(p)!; const e = g.edges[s.edge]; console.log(p, Math.round(s.distM), g.tagsOf(e.wayId)?.name, g.tagsOf(e.wayId)?.highway);
}
