import fs from "node:fs";
import { parseOverpass, RoadGraph } from "@apex/osm";
const [id, wpJson, which] = process.argv.slice(2);
const roads = parseOverpass(JSON.parse(fs.readFileSync(`.cache/${id}-roads.json`, "utf8")));
if (fs.existsSync(`.cache/${id}-raceway.json`)) roads.ways.push(...parseOverpass(JSON.parse(fs.readFileSync(`.cache/${id}-raceway.json`, "utf8"))).ways.filter((w) => !/pit/i.test(`${w.tags.name ?? ""} ${w.tags["name:en"] ?? ""}`) && !["pit_lane", "pitlane"].includes(w.tags.raceway ?? "")));
const g = new RoadGraph(); g.addWays(roads.ways);
const r = g.route(JSON.parse(wpJson), { closeLoop: true });
for (const k of which.split(",").map(Number)) {
  const l = r.legs[k - 1];
  const names = [...new Set(l.wayIds.map((w) => g.tagsOf(w)?.name ?? g.tagsOf(w)?.highway ?? "?"))];
  console.log(k, Math.round(l.lengthM), names.join(" > "));
}
