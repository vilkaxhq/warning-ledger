// Builds the demo page from demo/src, the library, the shared rules and
// the relay handler.
//
//   node scripts/build-demo.js
//       writes demo/index.html, one file with inline style and script
//   node scripts/build-demo.js --site <dir> [--fonts-css <file>]
//       writes <dir>/index.html, ledger.js and ledger.css, with no inline
//       script or style, for hosting under a strict CSP

import { readFile, writeFile, mkdir } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = (p) => readFile(new URL(p, root), "utf8");

// Wraps an ES module as a function scope that returns its exports.
function wrap(name, source, imports = "") {
  const exported = [...source.matchAll(/^export (?:async function|function|const|let) ([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  const body = source.replace(/^import [^;]+;\n/gm, "").replace(/^export /gm, "");
  return "const " + name + " = (() => {\n" + imports + body + "\nreturn { " + exported.join(", ") + " };\n})();\n";
}

const relaySrc = await read("relay/handler.js");
const relayImports = relaySrc.match(/^import \{([^}]+)\} from "\.\.\/lib\/ledger\.js";/m);
if (!relayImports) throw new Error("relay/handler.js import line changed");

const js = "// Warning Ledger demo. Built by scripts/build-demo.js from lib/ledger.js,\n// lib/rules.js, relay/handler.js and demo/src/demo.js. Do not edit.\n\"use strict\";\n" +
  // The demo never uses HMAC, so the test-only helper is left out.
  wrap("L", (await read("lib/ledger.js")).replace(/\n\/\/ HMAC is for local tests only[^\n]*\nexport async function hmacTestKey[\s\S]*?\n}\n/, "\n")) +
  wrap("Rules", await read("lib/rules.js")) +
  wrap("Relay", relaySrc, "const {" + relayImports[1] + "} = L;\n") +
  await read("demo/src/demo.js");
const css = await read("demo/src/demo.css");
const page = await read("demo/src/page.html");

const args = process.argv.slice(2);
const site = args.includes("--site") ? args[args.indexOf("--site") + 1] : null;

if (site) {
  const fontsCss = args.includes("--fonts-css") ? await readFile(args[args.indexOf("--fonts-css") + 1], "utf8") : "";
  await mkdir(site, { recursive: true });
  await writeFile(site + "/ledger.js", "(() => {\n" + js + "})();\n");
  await writeFile(site + "/ledger.css", fontsCss + css);
  await writeFile(site + "/index.html", page
    .replace("<!--STYLE-->", "<link rel=\"stylesheet\" href=\"ledger.css\">")
    .replace("<!--SCRIPT-->", "<script src=\"ledger.js\"></script>"));
  console.log("site written to " + site);
} else {
  const fonts = "<link rel=\"stylesheet\" href=\"https://fonts.googleapis.com/css2?family=Zilla+Slab:ital,wght@0,500;0,700;1,500&family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500&display=swap\">";
  await writeFile(new URL("demo/index.html", root), page
    .replace("<!--STYLE-->", fonts + "\n<style>\n" + css + "</style>")
    .replace("<!--SCRIPT-->", () => "<script>\n(() => {\n" + js.replace(/<\/script/gi, "<\\/script") + "})();\n</script>"));
  console.log("demo/index.html written");
}
