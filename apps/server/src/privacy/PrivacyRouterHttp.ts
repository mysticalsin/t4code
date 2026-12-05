// @effect-diagnostics nodeBuiltinImport:off -- direct loopback IPC to the local Rust Privacy Pre-Router sidecar
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import {
  resolvePrivacyRouterPolicy,
  setRuntimePrivacyRouterPolicy,
} from "@t3tools/provider-core/server/privacyRouterEnv";
import { requestUrl } from "../requestUrl.ts";

interface SidecarReply {
  readonly status: number;
  readonly contentType: string;
  readonly rawBody: string;
  readonly json: unknown;
}

const DEFAULT_ROUTER_HOME = NodePath.join(NodeOS.homedir(), "dev", "anything-llm-privacy-router");
const DEFAULT_BIN_PATH = NodePath.join(DEFAULT_ROUTER_HOME, "bin", "privacy-router");
const DEFAULT_MODEL_DIR = NodePath.join(DEFAULT_ROUTER_HOME, "models", "gliner", "gliner-pii-fp16");
const DEFAULT_VAULT_PATH = NodePath.join(
  DEFAULT_ROUTER_HOME,
  "server",
  "storage",
  "privacy-vault.enc",
);

function getSidecarBaseUrl(): string {
  return resolvePrivacyRouterPolicy(process.env).sidecarUrl;
}

export function requestRustPrivacySidecar(
  method: "GET" | "POST" | "DELETE",
  reqPath: string,
  payload?: unknown,
  options?: {
    readonly timeoutMs?: number;
    readonly headers?: Record<string, string>;
  },
): Promise<SidecarReply> {
  const socketPath = process.env.PRIVACY_CLOAK_DETECTOR_SOCKET || "";
  const baseUrl = getSidecarBaseUrl();
  const timeoutMs = options?.timeoutMs ?? 30_000;
  const body = payload !== undefined ? JSON.stringify(payload) : null;

  return new Promise((resolve, reject) => {
    const reqHeaders: Record<string, string | number> = { ...options?.headers };
    if (body !== null) {
      reqHeaders["content-type"] = "application/json";
      reqHeaders["content-length"] = Buffer.byteLength(body);
    }

    const urlObj = socketPath ? null : new URL(reqPath, baseUrl);
    const reqOptions: NodeHttp.RequestOptions = socketPath
      ? { socketPath, path: reqPath, method, headers: reqHeaders, timeout: timeoutMs }
      : {
          hostname: urlObj!.hostname,
          port: urlObj!.port,
          path: urlObj!.pathname + urlObj!.search,
          method,
          headers: reqHeaders,
          timeout: timeoutMs,
        };

    const req = NodeHttp.request(reqOptions, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const rawBody = Buffer.concat(chunks).toString("utf8");
        const contentType = String(res.headers["content-type"] ?? "");
        const status = res.statusCode ?? 500;
        let parsed: unknown = null;
        if (rawBody.length > 0 && contentType.includes("application/json")) {
          try {
            parsed = JSON.parse(rawBody);
          } catch {
            parsed = null;
          }
        }
        resolve({ status, contentType, rawBody, json: parsed });
      });
    });

    req.on("timeout", () => req.destroy(new Error("Privacy Pre-Router sidecar request timed out")));
    req.on("error", reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>) {
  return HttpServerResponse.text(JSON.stringify(body), {
    status,
    contentType: "application/json",
    ...(headers ? { headers } : {}),
  });
}

const readJsonBody = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  return yield* request.json.pipe(Effect.orElseSucceed(() => ({})));
});

const statusRoute = HttpRouter.add(
  "GET",
  "/api/privacy-router/status",
  Effect.promise(async () => {
    const policy = resolvePrivacyRouterPolicy(process.env);
    try {
      const [healthReply, statsReply] = await Promise.all([
        requestRustPrivacySidecar("GET", "/health", undefined, { timeoutMs: 4000 }),
        requestRustPrivacySidecar("GET", "/stats", undefined, { timeoutMs: 4000 }),
      ]);
      const health = (healthReply.json ?? {}) as Record<string, unknown>;
      const stats = (statsReply.json ?? {}) as Record<string, unknown>;
      const cache = (stats.cache ?? {}) as Record<string, unknown>;
      return jsonResponse({
        appName: "T4 Code",
        enabled: policy.enabled,
        interceptAgentEnvs: policy.interceptAgentEnvs,
        sidecarUrl: policy.sidecarUrl,
        mcpHttpEndpoint: `${policy.sidecarUrl}/mcp`,
        initialized: Boolean(health.ready),
        taxonomyCount: Number(health.loaded_labels ?? stats.taxonomy_count ?? 2720),
        registeredProviders: Number(health.registered_providers ?? 14),
        activeVaultMappings: Number(health.active_vault_mappings ?? 0),
        detector: {
          ready: Boolean(health.ready),
          backendId: String(health.backend_id ?? "rust_sidecar"),
          modelId: String(health.model_id ?? "gliner-pii-fp16"),
          offlineOnly: Boolean(health.offline_only ?? true),
        },
        cacheStats: {
          totalRequests: Number(cache.total_requests ?? 0),
          exactHits: Number(cache.exact_hits ?? 0),
          semanticHits: Number(cache.semantic_hits ?? 0),
          providerCacheHits: Number(cache.provider_cache_hits ?? 0),
          misses: Number(cache.misses ?? 0),
          providerCacheReadTokens: Number(cache.provider_cache_read_tokens ?? 0),
          estimatedUsdSaved: Number(cache.estimated_usd_saved ?? 0),
        },
      });
    } catch (error) {
      return jsonResponse({
        appName: "T4 Code",
        enabled: policy.enabled,
        interceptAgentEnvs: policy.interceptAgentEnvs,
        sidecarUrl: policy.sidecarUrl,
        mcpHttpEndpoint: `${policy.sidecarUrl}/mcp`,
        initialized: false,
        taxonomyCount: 0,
        registeredProviders: 0,
        activeVaultMappings: 0,
        detector: {
          ready: false,
          backendId: "unavailable",
          modelId: "offline",
          offlineOnly: true,
          error: error instanceof Error ? error.message : String(error),
        },
        cacheStats: {
          totalRequests: 0,
          exactHits: 0,
          semanticHits: 0,
          providerCacheHits: 0,
          misses: 0,
          providerCacheReadTokens: 0,
          estimatedUsdSaved: 0,
        },
      });
    }
  }),
);

const toggleRoute = HttpRouter.add(
  "POST",
  "/api/privacy-router/toggle",
  Effect.gen(function* () {
    const body = (yield* readJsonBody) as Record<string, unknown>;
    const current = resolvePrivacyRouterPolicy(process.env);
    const nextEnabled = typeof body.enabled === "boolean" ? body.enabled : current.enabled;
    const nextIntercept =
      typeof body.interceptAgentEnvs === "boolean"
        ? body.interceptAgentEnvs
        : current.interceptAgentEnvs;
    setRuntimePrivacyRouterPolicy({
      enabled: nextEnabled,
      interceptAgentEnvs: nextIntercept,
    });
    return jsonResponse(resolvePrivacyRouterPolicy(process.env));
  }),
);

const testCloakRoute = HttpRouter.add(
  "POST",
  "/api/privacy-router/test-cloak",
  Effect.gen(function* () {
    const body = (yield* readJsonBody) as Record<string, unknown>;
    const text = typeof body.text === "string" ? body.text : "";
    return yield* Effect.promise(async () => {
      try {
        const reply = await requestRustPrivacySidecar("POST", "/v1/test-cloak", { text });
        if (reply.status >= 400) {
          return jsonResponse({ error: reply.rawBody || `HTTP ${reply.status}` }, reply.status);
        }
        const out = (reply.json ?? {}) as Record<string, unknown>;
        const entities = Array.isArray(out.entities) ? out.entities : [];
        return jsonResponse({
          cloakedText: String(out.cloaked_text ?? text),
          restoredText: String(out.restored_text ?? text),
          entities: entities.map((entry) => {
            const e = entry as Record<string, unknown>;
            return {
              entityType: String(e.entity_type ?? "unknown"),
              category: String(e.category ?? "PII_IDENTITY"),
              score: Number(e.score ?? 0),
              detectorTier: String(e.detector_tier ?? "gliner"),
            };
          }),
          latencyUs: Number(out.latency_us ?? 0),
        });
      } catch (error) {
        return jsonResponse(
          { error: error instanceof Error ? error.message : "Privacy sidecar unavailable" },
          503,
        );
      }
    });
  }),
);

const auditsRoute = HttpRouter.add(
  "GET",
  "/api/privacy-router/audits",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = requestUrl(request);
    const rawLimit = Option.isSome(url) ? Number(url.value.searchParams.get("limit") ?? 50) : 50;
    const limit = Math.min(200, Math.max(1, Number.isFinite(rawLimit) ? rawLimit : 50));
    return yield* Effect.promise(async () => {
      try {
        const reply = await requestRustPrivacySidecar("GET", `/v1/audits?limit=${limit}`);
        const data = (reply.json ?? {}) as Record<string, unknown>;
        const rawAudits = Array.isArray(data.audits) ? data.audits : [];
        const audits = rawAudits.map((entry) => {
          const ev = entry as Record<string, unknown>;
          const latency = (ev.latency ?? {}) as Record<string, unknown>;
          return {
            eventId: String(ev.event_id ?? ""),
            timestamp: String(ev.timestamp ?? ""),
            workspaceId: String(ev.workspace_id ?? "default"),
            surface: String(ev.surface ?? "proxy"),
            providerName: String(ev.provider_name ?? "unknown"),
            action: String(ev.action ?? "cloaked"),
            totalEntitiesDetected: Number(ev.total_entities_detected ?? 0),
            latencyMs: {
              total: Math.round((Number(latency.total_us ?? 0) / 1000) * 100) / 100,
            },
          };
        });
        return jsonResponse({ audits });
      } catch {
        return jsonResponse({ audits: [] });
      }
    });
  }),
);

const listProvidersRoute = HttpRouter.add(
  "GET",
  "/api/privacy-router/providers",
  Effect.promise(async () => {
    try {
      const reply = await requestRustPrivacySidecar("GET", "/v1/providers");
      return jsonResponse(reply.json ?? { providers: [] }, reply.status);
    } catch (error) {
      return jsonResponse(
        { error: error instanceof Error ? error.message : "Sidecar unavailable", providers: [] },
        503,
      );
    }
  }),
);

const upsertProviderRoute = HttpRouter.add(
  "POST",
  "/api/privacy-router/providers",
  Effect.gen(function* () {
    const body = yield* readJsonBody;
    return yield* Effect.promise(async () => {
      try {
        const reply = await requestRustPrivacySidecar("POST", "/v1/providers", body);
        return jsonResponse(reply.json ?? { ok: reply.status < 400 }, reply.status);
      } catch (error) {
        return jsonResponse(
          { error: error instanceof Error ? error.message : "Sidecar unavailable" },
          503,
        );
      }
    });
  }),
);

const deleteProviderRoute = HttpRouter.add(
  "DELETE",
  "/api/privacy-router/providers/:name",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = requestUrl(request);
    const name = Option.isSome(url)
      ? decodeURIComponent(url.value.pathname.replace(/^\/api\/privacy-router\/providers\//, ""))
      : "";
    if (!name) return jsonResponse({ error: "Provider name required" }, 400);
    return yield* Effect.promise(async () => {
      try {
        const reply = await requestRustPrivacySidecar(
          "DELETE",
          `/v1/providers/${encodeURIComponent(name)}`,
        );
        return jsonResponse(reply.json ?? { name, deleted: reply.status < 400 }, reply.status);
      } catch (error) {
        return jsonResponse(
          { error: error instanceof Error ? error.message : "Sidecar unavailable" },
          503,
        );
      }
    });
  }),
);

const universalChatRoute = HttpRouter.add(
  "POST",
  "/api/privacy-router/universal/chat",
  Effect.gen(function* () {
    const body = yield* readJsonBody;
    return yield* Effect.promise(async () => {
      try {
        const reply = await requestRustPrivacySidecar("POST", "/v1/universal/chat", body, {
          timeoutMs: 60_000,
        });
        return jsonResponse(reply.json ?? { raw: reply.rawBody }, reply.status);
      } catch (error) {
        return jsonResponse(
          { error: error instanceof Error ? error.message : "Sidecar unavailable" },
          502,
        );
      }
    });
  }),
);

const mcpGetRoute = HttpRouter.add(
  "GET",
  "/api/privacy-router/mcp",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const accept = String(request.headers.accept ?? "").toLowerCase();
    if (accept.includes("text/event-stream")) {
      return HttpServerResponse.empty({
        status: 405,
        headers: { Allow: "POST, DELETE, OPTIONS" },
      });
    }
    return yield* Effect.promise(async () => {
      try {
        const reply = await requestRustPrivacySidecar("GET", "/mcp");
        return jsonResponse(reply.json ?? {}, reply.status);
      } catch (error) {
        return jsonResponse(
          { error: error instanceof Error ? error.message : "MCP endpoint unavailable" },
          503,
        );
      }
    });
  }),
);

const mcpDeleteRoute = HttpRouter.add(
  "DELETE",
  "/api/privacy-router/mcp",
  Effect.succeed(HttpServerResponse.empty({ status: 204 })),
);

const mcpPostRoute = HttpRouter.add(
  "POST",
  "/api/privacy-router/mcp",
  Effect.gen(function* () {
    const body = yield* readJsonBody;
    return yield* Effect.promise(async () => {
      try {
        const reply = await requestRustPrivacySidecar("POST", "/mcp", body, { timeoutMs: 60_000 });
        if (reply.status === 202 || reply.status === 204 || reply.rawBody.length === 0) {
          return HttpServerResponse.empty({ status: reply.status === 204 ? 204 : 202 });
        }
        return jsonResponse(reply.json ?? { raw: reply.rawBody }, reply.status);
      } catch (error) {
        return jsonResponse(
          { error: error instanceof Error ? error.message : "MCP endpoint unavailable" },
          503,
        );
      }
    });
  }),
);

const mcpConfigRoute = HttpRouter.add(
  "GET",
  "/api/privacy-router/mcp-config",
  Effect.sync(() => {
    const sidecarUrl = getSidecarBaseUrl();
    const binPath = process.env.PRIVACY_CLOAK_BIN_PATH || DEFAULT_BIN_PATH;
    const modelDir = process.env.CLOAK_MODEL_DIR || DEFAULT_MODEL_DIR;
    const vaultPath = process.env.PRIVACY_CLOAK_VAULT_PATH || DEFAULT_VAULT_PATH;
    return jsonResponse({
      mcpHttpEndpoint: `${sidecarUrl}/mcp`,
      t4McpProxy: "/api/privacy-router/mcp",
      stdioConfig: {
        mcpServers: {
          "privacy-router": {
            command: binPath,
            args: ["--mcp-stdio"],
            env: {
              CLOAK_MODEL_DIR: modelDir,
              PRIVACY_CLOAK_VAULT_PATH: vaultPath,
            },
          },
        },
      },
      httpConfig: {
        mcpServers: {
          "privacy-router": {
            type: "streamable",
            url: `${sidecarUrl}/mcp`,
          },
        },
      },
      apiEndpoints: {
        openaiChat: `${sidecarUrl}/v1/chat/completions`,
        openaiResponses: `${sidecarUrl}/v1/responses`,
        anthropicMessages: `${sidecarUrl}/v1/messages`,
        geminiGenerate: `${sidecarUrl}/v1beta/models/{model}:generateContent`,
        ollamaChat: `${sidecarUrl}/api/chat`,
        universalChat: `${sidecarUrl}/v1/universal/chat`,
        prefixProxyPattern: `${sidecarUrl}/proxy/{provider}/v1/chat/completions`,
      },
    });
  }),
);

const purgeWorkspaceRoute = HttpRouter.add(
  "POST",
  "/api/privacy-router/workspace/:workspaceId/purge",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = requestUrl(request);
    const match = Option.isSome(url)
      ? /^\/api\/privacy-router\/workspace\/([^/]+)\/purge$/.exec(url.value.pathname)
      : null;
    const workspaceId = match?.[1] ? decodeURIComponent(match[1]) : "default";
    return yield* Effect.promise(async () => {
      try {
        const reply = await requestRustPrivacySidecar(
          "POST",
          `/v1/workspace/${encodeURIComponent(workspaceId)}/purge`,
          {},
        );
        const out = (reply.json ?? {}) as Record<string, unknown>;
        return jsonResponse({
          workspaceId,
          purged: {
            mappingsDeleted: Number(out.vault_mappings_deleted ?? 0),
            cacheEntriesDeleted: Number(out.cache_entries_deleted ?? 0),
          },
        });
      } catch (error) {
        return jsonResponse(
          { error: error instanceof Error ? error.message : "Purge failed" },
          503,
        );
      }
    });
  }),
);

export const layer = Layer.mergeAll(
  statusRoute,
  toggleRoute,
  testCloakRoute,
  auditsRoute,
  listProvidersRoute,
  upsertProviderRoute,
  deleteProviderRoute,
  universalChatRoute,
  mcpGetRoute,
  mcpDeleteRoute,
  mcpPostRoute,
  mcpConfigRoute,
  purgeWorkspaceRoute,
);
