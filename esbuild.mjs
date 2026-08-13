import { build, context } from "esbuild";

const watchMode = process.argv.includes("--watch");

const extensionOptions = {
  entryPoints: ["src/extension.ts"],
  bundle: true,
  external: ["vscode"],
  format: "cjs",
  logLevel: "info",
  minify: false,
  outfile: "dist/extension.js",
  platform: "node",
  sourcemap: true,
  target: "node20"
};

const playerWebviewOptions = {
  entryPoints: ["webview/player.ts"],
  bundle: true,
  format: "iife",
  logLevel: "info",
  minify: false,
  outfile: "dist/player.js",
  platform: "browser",
  sourcemap: true,
  target: "chrome128"
};

const libraryWebviewOptions = {
  ...playerWebviewOptions,
  entryPoints: ["webview/library.ts"],
  outfile: "dist/library.js"
};

if (watchMode) {
  const extensionContext = await context(extensionOptions);
  const playerWebviewContext = await context(playerWebviewOptions);
  const libraryWebviewContext = await context(libraryWebviewOptions);
  await Promise.all([
    extensionContext.watch(),
    playerWebviewContext.watch(),
    libraryWebviewContext.watch()
  ]);
} else {
  await Promise.all([
    build(extensionOptions),
    build(playerWebviewOptions),
    build(libraryWebviewOptions)
  ]);
}
