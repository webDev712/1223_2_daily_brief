import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import postcss from "postcss";
import config from "../../postcss.config.mjs";

const require = createRequire(new URL("../../postcss.config.mjs", import.meta.url));
const plugins = Object.entries(config.plugins).map(([name, options]) => require(name)(options));
const files = readdirSync("app", { recursive: true });
const routes = new Set();
const view = readFileSync("app/_legacy/LegacyView.tsx", "utf8");
const shared = new Set(["styles/tokens.css", "src/components/css/Gallery.css", "src/components/css/GalleryPhoto.css"]);
const counts = { current: 0, legacy: 0 };
for (const file of files) {
  if (!file.endsWith(".css") || file.endsWith(".module.css") || shared.has(file)) continue;
  const from = "app/" + file;
  const input = readFileSync(from, "utf8");
  const legacy = file.startsWith("_legacy/");
  const mode = legacy ? "legacy" : "current";
  const route = file.match(/^_legacy\/styles\/page-([\w-]+)\.css$/)?.[1];
  if (route) routes.add(route);
  if (legacy) assert(view.includes('import "./' + file.slice(8) + '"'), file);
  const gate = route ? `:where(html:has([data-legacy-route="${route}"]))`
    : legacy ? ":where(html:has([data-legacy-route]))" : ":where(html:not(:has([data-legacy-route])))";
  const result = await postcss(plugins).process(input, { from });
  const output = postcss.parse(result.css);
  const animations = new Set();
  output.walkAtRules(/keyframes$/, rule => {
    if (legacy) assert(rule.params.startsWith("legacy-"), rule.params);
    animations.add(rule.params);
  });
  output.walkRules(rule => {
    for (let p = rule.parent; p; p = p.parent) {
      if (p.type === "rule" || /keyframes$/.test(p.name)) return;
    }
    for (const selector of rule.selectors) {
      assert(selector.replace(/^(html|\*)/, "").startsWith(gate), from + " " + selector);
      counts[mode]++;
    }
  });
  if (legacy) output.walkDecls(/^animation$/, decl => {
    const name = decl.value.split(/\s/)[0];
    assert(name === "none" || name.startsWith("var(") || animations.has(name), from + " " + name);
  });
}
assert.deepEqual(routes, new Set(readdirSync("app/_legacy/pages")));
assert(counts.current && counts.legacy);
for (const file of files.filter(f => f.startsWith("_legacy/") && f.endsWith(".tsx"))) {
  assert.doesNotMatch(readFileSync("app/" + file, "utf8"), /\/\(dashboard\)\/|legacyClassName/, file);
}
console.log(routes.size, "routes checked", counts);

if (process.argv.includes("--built")) {
  const dir = ".next/static";
  const bundledRoutes = new Set();
  const examples = new Set();
  for (const file of readdirSync(dir, { recursive: true }).filter(name => name.endsWith(".css"))) {
    postcss.parse(readFileSync(dir + "/" + file, "utf8")).walkRules(rule => {
      for (const selector of rule.selectors) {
        const route = selector.match(/\[data-legacy-route=["']?([\w-]+)/)?.[1];
        if (route) bundledRoutes.add(route);
        if (!/\.(?:daily-brief|reports|dashboard|user-circle|mentions-helper|user-block)(?![\w-])/.test(selector)) continue;
        if (/\.[\w-]+__[a-zA-Z0-9_-]{5}\b/.test(selector)) continue;
        assert(selector.includes("data-legacy-route"), file + " " + selector);
        if (/\.daily-brief(?![\w-])/.test(selector)) {
          if (selector.includes(":not(:has([data-legacy-route]")) examples.add("current");
          if (route === "daily-brief" && selector.includes(".report") &&
            rule.nodes.some(d => d.prop === "display" && d.value === "flex")) examples.add("legacy");
        }
      }
    });
  }
  assert.deepEqual(bundledRoutes, routes);
  assert.deepEqual(examples, new Set(["current", "legacy"]));
  console.log("Compiled CSS checked");
}
