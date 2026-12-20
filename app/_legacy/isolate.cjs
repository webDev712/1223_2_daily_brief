const shared = new Set([
  "styles/tokens.css",
  "src/components/css/Gallery.css",
  "src/components/css/GalleryPhoto.css",
]);

function sourceFile(result) {
  const source = (result.opts.from || "").replaceAll("\\", "/");
  const root = process.cwd().replaceAll("\\", "/") + "/";
  const relative = source.startsWith(root) ? source.slice(root.length) : source.replace(/^\.\//, "");
  if (!relative.startsWith("app/")) return null;
  const file = relative.slice(4);
  if (file.endsWith(".module.css") || shared.has(file)) return null;
  return file;
}

function scopeSelector(selector, condition) {
  const scope = `:where(html${condition})`;
  if (/^html\b/.test(selector)) return "html" + scope + selector.slice(4);
  if (/^(?::root\b|:host\b)/.test(selector)) return scope + selector;
  if (/^\*(?:$|::)/.test(selector)) return "*" + scope + selector.slice(1) + ", " + scope + " " + selector;
  return scope + " " + selector;
}

module.exports = () => ({
  postcssPlugin: "dailybrief-interface",
  Once(root, { result, postcss }) {
    if (sourceFile(result) === "globals.css") {
      root.append(postcss.atRule({ name: "source", params: 'not "./_legacy"' }));
    }
  },
  OnceExit(root, { result }) {
    const file = sourceFile(result);
    if (!file) return;
    const legacy = file.startsWith("_legacy/");
    const route = file.match(/^_legacy\/styles\/page-([\w-]+)\.css$/)?.[1];
    const marker = route ? `[data-legacy-route="${route}"]` : "[data-legacy-route]";
    const condition = legacy ? `:has(${marker})` : `:not(:has(${marker}))`;
    const animations = new Set();
    if (legacy) {
      root.walkAtRules(/keyframes$/, rule => {
        animations.add(rule.params);
        rule.params = "legacy-" + rule.params;
      });
      root.walkDecls(/^(?:-webkit-)?animation(?:-name)?$/, decl => {
        decl.value = decl.value.replace(/[\w-]+/g, name => animations.has(name) ? "legacy-" + name : name);
      });
    }
    root.walkRules(rule => {
      for (let parent = rule.parent; parent; parent = parent.parent) {
        if (parent.type === "rule" || /keyframes$/.test(parent.name)) return;
      }
      rule.selectors = rule.selectors.map(selector => scopeSelector(selector, condition));
    });
  },
});

module.exports.postcss = true;
