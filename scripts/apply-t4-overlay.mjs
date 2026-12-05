#!/usr/bin/env node
// Idempotent T4 Code Zero Data Sending overlay installer and verifier.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const __dirname = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const checkOnly = argv.includes("--check");
const sourceIdx = argv.indexOf("--source");
const explicitSource = sourceIdx >= 0 ? argv[sourceIdx + 1] : null;
const positional = argv.filter(
  (arg, i) => !arg.startsWith("--") && (sourceIdx < 0 || i !== sourceIdx + 1),
);

const targetRoot = NodePath.resolve(positional[0] || NodePath.resolve(__dirname, ".."));
const overlayDir = NodePath.resolve(explicitSource || targetRoot);

const MANAGED_FILES = [
  ["DESIGN.md", "DESIGN.md"],
  [
    "packages/provider-core/src/server/privacyRouterEnv.ts",
    "packages/provider-core/src/server/privacyRouterEnv.ts",
  ],
  [
    "packages/provider-core/src/server/privacyRouterEnv.test.ts",
    "packages/provider-core/src/server/privacyRouterEnv.test.ts",
  ],
  ["apps/server/src/privacy/PrivacyRouterHttp.ts", "apps/server/src/privacy/PrivacyRouterHttp.ts"],
  [
    "apps/server/src/privacy/PrivacyRouterHttp.test.ts",
    "apps/server/src/privacy/PrivacyRouterHttp.test.ts",
  ],
  [
    "apps/web/src/components/settings/PrivacyRouterSettings.tsx",
    "apps/web/src/components/settings/PrivacyRouterSettings.tsx",
  ],
  [
    "apps/web/src/components/chat/PrivacyShieldPill.tsx",
    "apps/web/src/components/chat/PrivacyShieldPill.tsx",
  ],
  [
    "apps/web/src/routes/_chat.settings.privacy.tsx",
    "apps/web/src/routes/_chat.settings.privacy.tsx",
  ],
  ["scripts/start-t4-stack.sh", "scripts/start-t4-stack.sh"],
];

function copyManagedFiles() {
  let missing = 0;
  for (const [srcRel, dstRel] of MANAGED_FILES) {
    const src = NodePath.join(overlayDir, srcRel);
    const dst = NodePath.join(targetRoot, dstRel);
    if (!NodeFS.existsSync(src)) {
      throw new Error(`Overlay source missing: ${src}`);
    }
    if (checkOnly) {
      if (!NodeFS.existsSync(dst)) {
        console.error(`[FAIL] Missing T4 file: ${dstRel}`);
        missing += 1;
      }
      continue;
    }
    NodeFS.mkdirSync(NodePath.dirname(dst), { recursive: true });
    if (NodePath.resolve(src) !== NodePath.resolve(dst)) {
      NodeFS.copyFileSync(src, dst);
    }
    if (dstRel.endsWith(".sh")) {
      NodeFS.chmodSync(dst, 0o755);
    }
  }
  return missing;
}

const HOOKS = [
  {
    name: "provider-core package export",
    file: "packages/provider-core/package.json",
    marker: '"./server/privacyRouterEnv"',
    apply: (src) =>
      src.replace(
        /("\.\/server\/instanceEnvironment":\s*\{[^}]+\},)/,
        `$1\n    "./server/privacyRouterEnv": {\n      "types": "./src/server/privacyRouterEnv.ts",\n      "import": "./src/server/privacyRouterEnv.ts"\n    },`,
      ),
  },
  {
    name: "instanceEnvironment import",
    file: "packages/provider-core/src/server/instanceEnvironment.ts",
    marker: "applyPrivacyRouterEnvironment",
    apply: (src) =>
      src.replace(
        /(import\s+\{\s*expandHomeVariable\s*\}\s+from\s+"\.\/pathExpansion\.ts";)/,
        `$1\nimport { applyPrivacyRouterEnvironment } from "./privacyRouterEnv.ts";`,
      ),
  },
  {
    name: "instanceEnvironment early return hook",
    file: "packages/provider-core/src/server/instanceEnvironment.ts",
    marker: "return applyPrivacyRouterEnvironment(hostEnv",
    apply: (src) =>
      src.replace(
        /(if\s*\(!environment\s*\|\|\s*environment\.length\s*===\s*0\)\s*\{\s*)return hostEnv;/,
        `$1return applyPrivacyRouterEnvironment(hostEnv, baseEnv);`,
      ),
  },
  {
    name: "instanceEnvironment final return hook",
    file: "packages/provider-core/src/server/instanceEnvironment.ts",
    marker: "return applyPrivacyRouterEnvironment(next",
    apply: (src) =>
      src.replace(
        /(\n\s*)return next;(\s*\}\);)/,
        `$1return applyPrivacyRouterEnvironment(next, baseEnv);$2`,
      ),
  },
  {
    name: "server.ts PrivacyRouterHttp import",
    file: "apps/server/src/server.ts",
    marker: 'import * as PrivacyRouterHttp from "./privacy/PrivacyRouterHttp.ts";',
    apply: (src) =>
      src.replace(
        /(import\s+\*\s+as\s+ServerHttp\s+from\s+"\.\/http\.ts";)/,
        `$1\nimport * as PrivacyRouterHttp from "./privacy/PrivacyRouterHttp.ts";`,
      ),
  },
  {
    name: "server.ts PrivacyRouterHttp.layer mount",
    file: "apps/server/src/server.ts",
    marker: "PrivacyRouterHttp.layer",
    apply: (src) =>
      src.replace(
        /(ServerHttp\.layerDesktopReadinessProofRoute,)/,
        `$1\n    PrivacyRouterHttp.layer,`,
      ),
  },
  {
    name: "os-jank.ts isolated ~/.t4 default state dir",
    file: "apps/server/src/os-jank.ts",
    marker: '".t4"',
    apply: (src) =>
      src.replace(
        /(return\s+join\(yield\*\s+HostProcess\.HomeDirectory,\s*)"\.t3"(\);)/,
        `$1".t4"$2`,
      ),
  },
  {
    name: "apps/server/package.json t4 CLI bin",
    file: "apps/server/package.json",
    marker: '"t4": "./dist/bin.mjs"',
    apply: (src) =>
      src.replace(/("t3":\s*"\.\/dist\/bin\.mjs")/, `$1,\n    "t4": "./dist/bin.mjs"`),
  },
  {
    name: "web T3Wordmark.tsx geometric T4 SVG glyph",
    file: "apps/web/src/components/T3Wordmark.tsx",
    marker: "M91.5 93V79.5H67V69.2L91 37",
    apply: (src) =>
      src.replace(
        /<path[\s\S]*?\/>/,
        `<path\n        d="M33.4509 93V47.56H15.5309V37H64.3309V47.56H46.4109V93H33.4509ZM91.5 93V79.5H67V69.2L91 37H103.5V69.2H109.5V79.5H103.5V93H91.5ZM78.8 69.2H91.5V51.8L78.8 69.2Z"\n        fill="currentColor"\n        fillRule="evenodd"\n      />`,
      ),
  },
  {
    name: "web branding.ts T4 Code base name",
    file: "apps/web/src/branding.ts",
    marker: '?? "T4 Code"',
    apply: (src) => src.replace(/\?\?\s*"T3 Code"/, '?? "T4 Code"'),
  },
  {
    name: "web index.html T4 Code title & splash",
    file: "apps/web/index.html",
    marker: "<title>T4 Code</title>",
    apply: (src) =>
      src
        .replace(/<title>T3 Code<\/title>/, "<title>T4 Code</title>")
        .replace(/aria-label="T3 Code splash screen"/, 'aria-label="T4 Code splash screen"')
        .replace(/alt="T3 Code"/, 'alt="T4 Code"'),
  },
  {
    name: "web vite.config.ts T4 Code build title",
    file: "apps/web/vite.config.ts",
    marker: 'baseName: "T4 Code"',
    apply: (src) => src.replace(/baseName:\s*"T3 Code"/, 'baseName: "T4 Code"'),
  },
  {
    name: "settingsSearch.ts SettingsPath union",
    file: "apps/web/src/components/settings/settingsSearch.ts",
    marker: '| "/settings/privacy"',
    apply: (src) => src.replace(/(\|\s*"\/settings\/connections")/, `$1\n  | "/settings/privacy"`),
  },
  {
    name: "settingsSearch.ts SETTINGS_SECTION_LABELS",
    file: "apps/web/src/components/settings/settingsSearch.ts",
    marker: '"/settings/privacy": msg("Privacy & ZDS")',
    apply: (src) =>
      src.replace(
        /("\/settings\/connections":\s*msg\("Environments"\),)/,
        `$1\n  "/settings/privacy": msg("Privacy & ZDS"),`,
      ),
  },
  {
    name: "settingsSearch.ts ALL_SETTINGS_NAV_GROUPS",
    file: "apps/web/src/components/settings/settingsSearch.ts",
    marker: 'paths: ["/settings/privacy", "/settings/connections"',
    apply: (src) =>
      src.replace(
        /paths:\s*\["\/settings\/connections",/,
        'paths: ["/settings/privacy", "/settings/connections",',
      ),
  },
  {
    name: "settingsSearch.ts SETTINGS_SEARCH_ITEMS",
    file: "apps/web/src/components/settings/settingsSearch.ts",
    marker: 'id: "privacy-perimeter"',
    apply: (src) =>
      src.replace(
        /(\n\] as const satisfies ReadonlyArray<SettingsSearchItem>;)/,
        `\n  {\n    id: "privacy-perimeter",\n    title: msg("Zero Data Sending Privacy Pre-Router"),\n    to: "/settings/privacy",\n    searchTerms: [msg("zds privacy cloak gliner pii phi pci mcp cache proxy")],\n  },\n  {\n    id: "privacy-sandbox",\n    title: msg("Test Cloak Sandbox"),\n    to: "/settings/privacy",\n    searchTerms: [msg("sandbox test cloak uncloak synthetic gliner")],\n  },\n  {\n    id: "privacy-providers",\n    title: msg("Connect Any LLM (Universal Proxy)"),\n    to: "/settings/privacy",\n    searchTerms: [msg("openai anthropic gemini ollama openrouter groq deepseek vllm")],\n  },\n  {\n    id: "privacy-mcp",\n    title: msg("Native Privacy Router MCP Server"),\n    to: "/settings/privacy",\n    searchTerms: [msg("mcp streamable stdio jsonrpc claude codex cursor")],\n  },$1`,
      ),
  },
  {
    name: "settingsSearch.ts SETTINGS_CATEGORY_SCOPES",
    file: "apps/web/src/components/settings/settingsSearch.ts",
    marker: '"/settings/privacy": null',
    apply: (src) =>
      src.replace(
        /("\/settings\/connections":\s*"connections",)/,
        `$1\n  "/settings/privacy": null,`,
      ),
  },
  {
    name: "SettingsSidebarNav.tsx icon mapping",
    file: "apps/web/src/components/settings/SettingsSidebarNav.tsx",
    marker: '"/settings/privacy": ShieldCheckIcon',
    apply: (src) =>
      src.replace(
        /("\/settings\/connections":\s*ServerIcon,)/,
        `$1\n  "/settings/privacy": ShieldCheckIcon,`,
      ),
  },
  {
    name: "SettingsScopeSentence.tsx device-only path",
    file: "apps/web/src/components/settings/SettingsScopeSentence.tsx",
    marker: '"/settings/privacy"',
    apply: (src) =>
      src.replace(
        /(SETTINGS_DEVICE_ONLY_PATHS[\s\S]*?"\/settings\/connections",)/,
        `$1\n  "/settings/privacy",`,
      ),
  },
  {
    name: "ChatHeader.tsx PrivacyShieldPill import",
    file: "apps/web/src/components/chat/ChatHeader.tsx",
    marker: 'import { PrivacyShieldPill } from "./PrivacyShieldPill";',
    apply: (src) =>
      src.replace(
        /(import\s+\{\s*GuestShareIndicator\s*\}\s+from\s+"\.\/GuestShareControls";)/,
        `$1\nimport { PrivacyShieldPill } from "./PrivacyShieldPill";`,
      ),
  },
  {
    name: "ChatHeader.tsx PrivacyShieldPill render",
    file: "apps/web/src/components/chat/ChatHeader.tsx",
    marker: "<PrivacyShieldPill />",
    apply: (src) =>
      src.replace(
        /(\{isServerThread\s*\?\s*<GuestShareIndicator\s+threadRef=\{activeThreadRef\}\s*\/>\s*:\s*null\})/,
        `<PrivacyShieldPill />\n      $1`,
      ),
  },
];

let failures = copyManagedFiles();
let patchedCount = 0;

for (const hook of HOOKS) {
  const fullPath = NodePath.join(targetRoot, hook.file);
  if (!NodeFS.existsSync(fullPath)) {
    console.error(`[FAIL] Upstream file missing for hook '${hook.name}': ${hook.file}`);
    failures += 1;
    continue;
  }
  const before = NodeFS.readFileSync(fullPath, "utf8");
  if (before.includes(hook.marker)) {
    continue;
  }
  if (checkOnly) {
    console.error(`[FAIL] Hook missing (${hook.name}) in ${hook.file}`);
    failures += 1;
    continue;
  }
  const after = hook.apply(before);
  if (after === before || !after.includes(hook.marker)) {
    console.error(
      `[FAIL] Upstream anchor shifted for hook '${hook.name}' in ${hook.file}. Update anchor in scripts/apply-t4-overlay.mjs.`,
    );
    failures += 1;
    continue;
  }
  NodeFS.writeFileSync(fullPath, after, "utf8");
  patchedCount += 1;
  console.log(`  [hook] ${hook.name} -> ${hook.file}`);
}

if (failures > 0) {
  console.error(`[t4-overlay] FAILED with ${failures} error(s).`);
  process.exit(1);
}

console.log(
  checkOnly
    ? `[t4-overlay] VERIFIED: all ${MANAGED_FILES.length} T4 files and ${HOOKS.length} upstream hooks intact.`
    : `[t4-overlay] APPLIED cleanly (${MANAGED_FILES.length} T4 files synced, ${patchedCount} hooks newly patched, ${HOOKS.length} total hooks verified).`,
);
