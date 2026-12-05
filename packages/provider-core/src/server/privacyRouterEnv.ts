export interface PrivacyRouterEnvPolicy {
  readonly enabled: boolean;
  readonly sidecarUrl: string;
  readonly interceptAgentEnvs: boolean;
}

let runtimeOverride: Partial<PrivacyRouterEnvPolicy> | null = null;

export function setRuntimePrivacyRouterPolicy(next: Partial<PrivacyRouterEnvPolicy> | null): void {
  runtimeOverride = next === null ? null : { ...runtimeOverride, ...next };
}

export function resolvePrivacyRouterPolicy(
  baseEnv: NodeJS.ProcessEnv = process.env,
): PrivacyRouterEnvPolicy {
  const envFlag = baseEnv.T4_PRIVACY_CLOAK_ENABLED ?? baseEnv.PRIVACY_CLOAK_ENABLED;
  const envEnabled = envFlag === "true" || envFlag === "1";
  const envIntercept = (baseEnv.T4_PRIVACY_INTERCEPT_AGENTS ?? "true") !== "false";
  const rawUrl =
    runtimeOverride?.sidecarUrl ??
    baseEnv.T4_PRIVACY_ROUTER_URL ??
    baseEnv.PRIVACY_CLOAK_SIDECAR_URL ??
    "http://127.0.0.1:8899";

  return {
    enabled: runtimeOverride?.enabled ?? envEnabled,
    sidecarUrl: rawUrl.replace(/\/+$/, ""),
    interceptAgentEnvs: runtimeOverride?.interceptAgentEnvs ?? envIntercept,
  };
}

function appendLoopbackNoProxy(existing: string | undefined): string {
  const required = ["127.0.0.1", "localhost", "::1"];
  const current = (existing ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  const existingLower = new Set(current.map((entry) => entry.toLowerCase()));
  for (const host of required) {
    if (!existingLower.has(host)) {
      current.push(host);
    }
  }
  return current.join(",");
}

/**
 * Injects local Rust Privacy Pre-Router URLs into spawned coding agent environments
 * (Claude Code, Codex, Cursor, OpenCode, Pi, Kiro, ACP, and terminals) without
 * overriding explicit user-provided provider endpoints.
 */
export function applyPrivacyRouterEnvironment(
  env: NodeJS.ProcessEnv,
  baseEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const policy = resolvePrivacyRouterPolicy(baseEnv);
  if (!policy.enabled || !policy.interceptAgentEnvs) {
    return env;
  }

  const base = policy.sidecarUrl;
  const next: NodeJS.ProcessEnv = { ...env };
  const defaults: ReadonlyArray<readonly [string, string]> = [
    ["ANTHROPIC_BASE_URL", base],
    ["OPENAI_BASE_URL", `${base}/v1`],
    ["OPENAI_API_BASE", `${base}/v1`],
    ["GEMINI_API_BASE_URL", `${base}/v1beta`],
    ["GOOGLE_GEMINI_BASE_URL", base],
    ["T4_PRIVACY_ROUTER_URL", base],
    ["T4_PRIVACY_MCP_URL", `${base}/mcp`],
    ["PRIVACY_CLOAK_ENABLED", "true"],
  ];

  for (const [key, value] of defaults) {
    if (!next[key] || next[key]?.trim().length === 0) {
      next[key] = value;
    }
  }

  const mergedNoProxy = appendLoopbackNoProxy(next.NO_PROXY ?? next.no_proxy);
  next.NO_PROXY = mergedNoProxy;
  next.no_proxy = mergedNoProxy;
  return next;
}
