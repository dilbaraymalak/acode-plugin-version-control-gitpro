import * as esbuild from "esbuild";
import { sassPlugin } from "esbuild-sass-plugin";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// Same CodeMirror redirect the plugin's own build uses: the Acode runtime
// provides these modules at runtime, and the harness does too.
const codemirrorExternal = {
  name: "codemirror-external",
  setup(build) {
    build.onResolve(
      { filter: /^@codemirror\/(state|view|language|autocomplete|commands|lint|search)$|^codemirror$/ },
      (args) => ({ path: args.path, namespace: "codemirror-external" })
    );
    build.onLoad({ filter: /.*/, namespace: "codemirror-external" }, (args) => ({
      contents: `module.exports = acode.require('${args.path}');`,
      loader: "js",
    }));
  },
};

const base = {
  absWorkingDir: ROOT,
  outdir: "web/dist",
  bundle: true,
  format: "iife",
  target: ["chrome110"],
  platform: "browser",
  logLevel: "info",
  color: true,
  loader: { ".json": "json" },
  resolveExtensions: [".ts", ".d.ts", ".js", ".json"],
};

function reloadPlugin(onRebuild) {
  return {
    name: "reload",
    setup(build) {
      build.onEnd((result) => onRebuild?.(result));
    },
  };
}

export async function buildAll({ watch = false, onRebuild } = {}) {
  const pluginCtx = await esbuild.context({
    ...base,
    entryPoints: ["web/plugin.ts"],
    plugins: [codemirrorExternal, sassPlugin(), reloadPlugin(onRebuild)],
  });

  const harnessCtx = await esbuild.context({
    ...base,
    entryPoints: ["web/harness.ts"],
    plugins: [sassPlugin(), reloadPlugin(onRebuild)],
  });

  if (!watch) {
    await Promise.all([pluginCtx.rebuild(), harnessCtx.rebuild()]);
    await Promise.all([pluginCtx.dispose(), harnessCtx.dispose()]);
    return;
  }

  await Promise.all([pluginCtx.rebuild(), harnessCtx.rebuild()]);
  await Promise.all([pluginCtx.watch(), harnessCtx.watch()]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await buildAll();
  console.log("Built web/dist/harness.js and web/dist/plugin.js");
}
