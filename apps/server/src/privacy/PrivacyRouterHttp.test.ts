// @effect-diagnostics nodeBuiltinImport:off -- spawns ephemeral loopback mock sidecar for integration verification
import * as NodeHttp from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  applyPrivacyRouterEnvironment,
  setRuntimePrivacyRouterPolicy,
} from "@t3tools/provider-core/server/privacyRouterEnv";
import { requestRustPrivacySidecar } from "./PrivacyRouterHttp.ts";

describe("T4 PrivacyRouterHttp & Agent Env Integration", () => {
  let mockSidecar: NodeHttp.Server;
  let mockPort = 0;
  const capturedUpstreamBodies: string[] = [];

  beforeAll(async () => {
    mockSidecar = NodeHttp.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        if (req.url === "/health") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              ready: true,
              backend_id: "rust_ort_gliner_span",
              model_id: "gliner-pii-fp16",
              loaded_labels: 2720,
              offline_only: true,
              registered_providers: 14,
              active_vault_mappings: 0,
            }),
          );
          return;
        }
        if (req.url === "/v1/test-cloak") {
          const parsed = JSON.parse(raw) as { text?: string };
          const text = parsed.text ?? "";
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              cloaked_text: text.replace("Maria Gonzalez", "Jack Keller"),
              restored_text: text,
              entities: [
                {
                  entity_type: "person_name",
                  category: "PII_IDENTITY",
                  score: 0.99,
                  detector_tier: "gliner_fp16",
                },
              ],
              latency_us: 1200,
            }),
          );
          return;
        }
        if (req.url === "/v1/chat/completions") {
          // Simulate local Privacy Pre-Router cloaking outbound wire traffic
          const cloakedWire = raw.replace("Paul Atreides", "Daniel Carter");
          capturedUpstreamBodies.push(cloakedWire);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              id: "cmpl_t4_test",
              choices: [
                {
                  index: 0,
                  message: { role: "assistant", content: "Restored reply for Paul Atreides" },
                },
              ],
            }),
          );
          return;
        }
        if (req.url === "/mcp" && req.method === "POST") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: { tools: [{ name: "privacy_chat_completion" }] },
            }),
          );
          return;
        }
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "not found" }));
      });
    });

    await new Promise<void>((resolve) => {
      mockSidecar.listen(0, "127.0.0.1", () => {
        const addr = mockSidecar.address();
        if (addr && typeof addr === "object") {
          mockPort = addr.port;
        }
        resolve();
      });
    });

    setRuntimePrivacyRouterPolicy({
      enabled: true,
      interceptAgentEnvs: true,
      sidecarUrl: `http://127.0.0.1:${mockPort}`,
    });
  });

  afterAll(async () => {
    setRuntimePrivacyRouterPolicy(null);
    await new Promise<void>((resolve) => mockSidecar.close(() => resolve()));
  });

  it("communicates with the local Privacy Pre-Router over loopback IPC", async () => {
    const health = await requestRustPrivacySidecar("GET", "/health");
    expect(health.status).toBe(200);
    expect((health.json as Record<string, unknown>).backend_id).toBe("rust_ort_gliner_span");

    const sandbox = await requestRustPrivacySidecar("POST", "/v1/test-cloak", {
      text: "Send notes for Maria Gonzalez.",
    });
    expect(sandbox.status).toBe(200);
    const body = sandbox.json as Record<string, unknown>;
    expect(String(body.cloaked_text)).not.toContain("Maria Gonzalez");
    expect(String(body.restored_text)).toContain("Maria Gonzalez");
  });

  it("routes coding agent environments to the local ZDS endpoint with zero plaintext wire leak", async () => {
    const agentEnv = applyPrivacyRouterEnvironment({ PATH: "/usr/bin" }, {});
    expect(agentEnv.OPENAI_BASE_URL).toBe(`http://127.0.0.1:${mockPort}/v1`);
    expect(agentEnv.ANTHROPIC_BASE_URL).toBe(`http://127.0.0.1:${mockPort}`);
    expect(agentEnv.T4_PRIVACY_MCP_URL).toBe(`http://127.0.0.1:${mockPort}/mcp`);

    // Simulate a coding agent (e.g. Codex) calling OPENAI_BASE_URL/chat/completions
    const reply = await requestRustPrivacySidecar("POST", "/v1/chat/completions", {
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "Refactor payroll for Paul Atreides" }],
    });
    expect(reply.status).toBe(200);
    expect(capturedUpstreamBodies.join("\n")).not.toContain("Paul Atreides");
    expect(capturedUpstreamBodies.join("\n")).toContain("Daniel Carter");
  });
});
