import { afterEach, describe, expect, it } from "vitest";
import {
  applyPrivacyRouterEnvironment,
  resolvePrivacyRouterPolicy,
  setRuntimePrivacyRouterPolicy,
} from "./privacyRouterEnv.ts";

describe("privacyRouterEnv", () => {
  afterEach(() => {
    setRuntimePrivacyRouterPolicy(null);
  });

  it("leaves environment untouched when ZDS privacy interception is inactive", () => {
    const base = { PATH: "/usr/bin" };
    const result = applyPrivacyRouterEnvironment({ ...base }, base);
    expect(result).toEqual(base);
  });

  it("injects local Privacy Pre-Router endpoints into coding agent environments when enabled", () => {
    const base = {
      PATH: "/usr/bin",
      PRIVACY_CLOAK_ENABLED: "true",
      PRIVACY_CLOAK_SIDECAR_URL: "http://127.0.0.1:8899/",
    };
    const result = applyPrivacyRouterEnvironment({ PATH: "/usr/bin" }, base);
    expect(result.ANTHROPIC_BASE_URL).toBe("http://127.0.0.1:8899");
    expect(result.OPENAI_BASE_URL).toBe("http://127.0.0.1:8899/v1");
    expect(result.GEMINI_API_BASE_URL).toBe("http://127.0.0.1:8899/v1beta");
    expect(result.T4_PRIVACY_MCP_URL).toBe("http://127.0.0.1:8899/mcp");
    expect(result.NO_PROXY).toContain("127.0.0.1");
    expect(result.NO_PROXY).toContain("localhost");
  });

  it("preserves explicit user-configured base URLs and respects runtime toggles", () => {
    setRuntimePrivacyRouterPolicy({
      enabled: true,
      interceptAgentEnvs: true,
      sidecarUrl: "http://127.0.0.1:8899",
    });
    const policy = resolvePrivacyRouterPolicy({});
    expect(policy.enabled).toBe(true);

    const result = applyPrivacyRouterEnvironment(
      { OPENAI_BASE_URL: "http://127.0.0.1:8899/proxy/groq/v1" },
      {},
    );
    expect(result.OPENAI_BASE_URL).toBe("http://127.0.0.1:8899/proxy/groq/v1");
    expect(result.ANTHROPIC_BASE_URL).toBe("http://127.0.0.1:8899");
  });
});
