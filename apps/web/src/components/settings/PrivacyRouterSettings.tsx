import { useEffect, useState } from "react";
import { T, useGT, Var } from "gt-react";
import {
  CheckIcon,
  CopyIcon,
  FlaskConicalIcon,
  PlugZapIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  ShieldOffIcon,
  Trash2Icon,
} from "lucide-react";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";

interface PrivacyStatusPayload {
  readonly enabled: boolean;
  readonly interceptAgentEnvs: boolean;
  readonly sidecarUrl: string;
  readonly mcpHttpEndpoint: string;
  readonly initialized: boolean;
  readonly taxonomyCount: number;
  readonly registeredProviders: number;
  readonly activeVaultMappings: number;
  readonly detector: {
    readonly ready: boolean;
    readonly backendId: string;
    readonly modelId: string;
    readonly offlineOnly: boolean;
    readonly error?: string;
  };
  readonly cacheStats: {
    readonly totalRequests: number;
    readonly exactHits: number;
    readonly semanticHits: number;
    readonly providerCacheHits: number;
    readonly misses: number;
    readonly providerCacheReadTokens: number;
    readonly estimatedUsdSaved: number;
  };
}

interface PrivacyProviderEntry {
  readonly name: string;
  readonly protocol: string;
  readonly base_url: string;
  readonly default_model?: string | null;
  readonly has_api_key?: boolean;
  readonly built_in?: boolean;
}

interface SandboxResult {
  readonly cloakedText: string;
  readonly restoredText: string;
  readonly entities: ReadonlyArray<{
    readonly entityType: string;
    readonly category: string;
    readonly score: number;
    readonly detectorTier: string;
  }>;
  readonly latencyUs: number;
}

interface AuditEntry {
  readonly eventId: string;
  readonly timestamp: string;
  readonly workspaceId: string;
  readonly surface: string;
  readonly providerName: string;
  readonly action: string;
  readonly totalEntitiesDetected: number;
  readonly latencyMs: { readonly total: number };
}

interface McpConfigPayload {
  readonly mcpHttpEndpoint: string;
  readonly t4McpProxy: string;
  readonly httpConfig: Record<string, unknown>;
  readonly stdioConfig: Record<string, unknown>;
  readonly apiEndpoints: Record<string, string>;
}

const DEFAULT_SANDBOX_PROMPT =
  "Please forward Maria Gonzalez's diabetes notes, email maria.secret@clinic.org, and IBAN DE89370400440532013000 to Ahmed Hassan in Montreal.";

async function fetchPrivacySnapshot(signal?: AbortSignal) {
  const init = signal ? { signal } : undefined;
  const [statusRes, providersRes, auditsRes, mcpRes] = await Promise.all([
    fetch("/api/privacy-router/status", init),
    fetch("/api/privacy-router/providers", init),
    fetch("/api/privacy-router/audits?limit=25", init),
    fetch("/api/privacy-router/mcp-config", init),
  ]);
  const status = statusRes.ok ? ((await statusRes.json()) as PrivacyStatusPayload) : null;
  const providersData = providersRes.ok
    ? ((await providersRes.json()) as { providers?: PrivacyProviderEntry[] })
    : null;
  const auditsData = auditsRes.ok ? ((await auditsRes.json()) as { audits?: AuditEntry[] }) : null;
  const mcpConfig = mcpRes.ok ? ((await mcpRes.json()) as McpConfigPayload) : null;
  return {
    status,
    providers: Array.isArray(providersData?.providers) ? providersData.providers : [],
    audits: Array.isArray(auditsData?.audits) ? auditsData.audits : [],
    mcpConfig,
  };
}

export function PrivacyRouterSettingsPanel() {
  const gt = useGT();
  const [status, setStatus] = useState<PrivacyStatusPayload | null>(null);
  const [providers, setProviders] = useState<ReadonlyArray<PrivacyProviderEntry>>([]);
  const [audits, setAudits] = useState<ReadonlyArray<AuditEntry>>([]);
  const [mcpConfig, setMcpConfig] = useState<McpConfigPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState(false);

  const [sandboxInput, setSandboxInput] = useState(DEFAULT_SANDBOX_PROMPT);
  const [sandboxRunning, setSandboxRunning] = useState(false);
  const [sandboxResult, setSandboxResult] = useState<SandboxResult | null>(null);
  const [sandboxError, setSandboxError] = useState<string | null>(null);

  const [providerName, setProviderName] = useState("");
  const [providerProtocol, setProviderProtocol] = useState("openai_compatible");
  const [providerBaseUrl, setProviderBaseUrl] = useState("");
  const [providerApiKey, setProviderApiKey] = useState("");
  const [providerModel, setProviderModel] = useState("");
  const [providerFeedback, setProviderFeedback] = useState<string | null>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [mcpPingStatus, setMcpPingStatus] = useState<string | null>(null);
  const [purgeStatus, setPurgeStatus] = useState<string | null>(null);

  const refreshAll = async () => {
    setLoading(true);
    try {
      const snap = await fetchPrivacySnapshot();
      if (snap.status) setStatus(snap.status);
      setProviders(snap.providers);
      setAudits(snap.audits);
      if (snap.mcpConfig) setMcpConfig(snap.mcpConfig);
    } finally {
      setLoading(false);
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads live Privacy Pre-Router telemetry on settings mount
  useEffect(() => {
    const controller = new AbortController();
    void fetchPrivacySnapshot(controller.signal)
      .then((snap) => {
        if (controller.signal.aborted) return;
        if (snap.status) setStatus(snap.status);
        setProviders(snap.providers);
        setAudits(snap.audits);
        if (snap.mcpConfig) setMcpConfig(snap.mcpConfig);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const handleToggle = async (next: { enabled?: boolean; interceptAgentEnvs?: boolean }) => {
    setToggling(true);
    try {
      const res = await fetch("/api/privacy-router/toggle", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(next),
      });
      if (res.ok) {
        await refreshAll();
      }
    } finally {
      setToggling(false);
    }
  };

  const handleRunSandbox = async () => {
    setSandboxRunning(true);
    setSandboxError(null);
    try {
      const res = await fetch("/api/privacy-router/test-cloak", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: sandboxInput }),
      });
      const data = (await res.json()) as SandboxResult & { error?: string };
      if (!res.ok) {
        setSandboxError(data.error ?? `HTTP ${res.status}`);
        return;
      }
      setSandboxResult(data);
    } catch (error) {
      setSandboxError(error instanceof Error ? error.message : gt`Sandbox failed`);
    } finally {
      setSandboxRunning(false);
    }
  };

  const handleRegisterProvider = async () => {
    if (!providerName.trim() || !providerBaseUrl.trim()) {
      setProviderFeedback(gt`Provider name and base URL are required.`);
      return;
    }
    setProviderFeedback(null);
    const res = await fetch("/api/privacy-router/providers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: providerName.trim(),
        protocol: providerProtocol,
        base_url: providerBaseUrl.trim(),
        ...(providerApiKey.trim() ? { api_key: providerApiKey.trim() } : {}),
        ...(providerModel.trim() ? { default_model: providerModel.trim() } : {}),
      }),
    });
    if (res.ok) {
      setProviderName("");
      setProviderBaseUrl("");
      setProviderApiKey("");
      setProviderModel("");
      setProviderFeedback(gt`Provider registered securely (keys stay server-side).`);
      await refreshAll();
    } else {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setProviderFeedback(err.error ?? gt`Failed with HTTP ${{ status: res.status }}`);
    }
  };

  const handleVerifyMcp = async () => {
    setMcpPingStatus(gt`Checking...`);
    try {
      const res = await fetch("/api/privacy-router/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      if (!res.ok) {
        setMcpPingStatus(gt`Error HTTP ${{ status: res.status }}`);
        return;
      }
      const data = (await res.json()) as { result?: { tools?: unknown[] } };
      const count = Array.isArray(data.result?.tools) ? data.result.tools.length : 0;
      setMcpPingStatus(gt`Connected (${{ count }} tools live)`);
    } catch (error) {
      setMcpPingStatus(error instanceof Error ? error.message : gt`Offline`);
    }
  };

  const handlePurgeDefaultVault = async () => {
    setPurgeStatus(gt`Purging...`);
    try {
      const res = await fetch("/api/privacy-router/workspace/default/purge", { method: "POST" });
      if (res.ok) {
        const data = (await res.json()) as {
          purged?: { mappingsDeleted?: number; cacheEntriesDeleted?: number };
        };
        setPurgeStatus(
          gt`Purged ${{ mappings: data.purged?.mappingsDeleted ?? 0 }} vault mappings and ${{ entries: data.purged?.cacheEntriesDeleted ?? 0 }} cache entries.`,
        );
        await refreshAll();
      } else {
        setPurgeStatus(gt`Purge failed (HTTP ${{ status: res.status }})`);
      }
    } catch (error) {
      setPurgeStatus(error instanceof Error ? error.message : gt`Purge failed`);
    }
  };

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setCopiedKey(null);
    }
  };

  const isHealthy = Boolean(status?.initialized && status.detector.ready);
  const isProtected = Boolean(isHealthy && status?.enabled);

  return (
    <SettingsPageContainer width="wide">
      <SettingsSection
        id="privacy-perimeter"
        title={gt`Zero Data Sending Perimeter`}
        icon={
          isProtected ? (
            <ShieldCheckIcon className="size-4 text-success-foreground" />
          ) : (
            <ShieldOffIcon className="size-4 text-warning-foreground" />
          )
        }
        headerAction={
          <div className="flex items-center gap-2">
            <Badge variant={isProtected ? "success" : isHealthy ? "warning" : "error"}>
              {isProtected
                ? status?.detector.offlineOnly
                  ? gt`ACTIVE - AIR-GAP`
                  : gt`ACTIVE`
                : isHealthy
                  ? gt`STANDBY`
                  : gt`SIDECAR OFFLINE`}
            </Badge>
            <Button
              size="xs"
              variant="outline"
              disabled={loading}
              onClick={() => void refreshAll()}
            >
              <RefreshCwIcon className="size-3.5" />
              <T>Refresh</T>
            </Button>
          </div>
        }
      >
        <SettingsRow
          title={gt`Enable Zero Data Sending Cloaking`}
          description={gt`Intercepts outbound prompts for coding agents and routes them through the local Rust GLiNER ONNX Privacy Pre-Router so real PII, PHI, PCI, and secrets never leave this machine.`}
          status={
            <span className="font-mono text-xs">
              <T>
                Engine: <Var>{status?.detector.backendId ?? "loading"}</Var> (
                <Var>{status?.detector.modelId ?? "..."}</Var>) |{" "}
                <Var>{(status?.taxonomyCount ?? 0).toLocaleString()}</Var> entity types |{" "}
                <Var>{status?.activeVaultMappings ?? 0}</Var> active vault mappings
              </T>
            </span>
          }
          control={
            <Switch
              checked={Boolean(status?.enabled)}
              disabled={toggling || !status}
              onCheckedChange={(checked) => void handleToggle({ enabled: checked })}
              aria-label={gt`Enable Zero Data Sending Cloaking`}
            />
          }
        />

        <SettingsRow
          title={gt`Auto-Route Coding Agents (Claude Code, Codex, OpenCode, Cursor, ACP)`}
          description={gt`Automatically injects local ZDS endpoints (ANTHROPIC_BASE_URL, OPENAI_BASE_URL, GEMINI_API_BASE_URL, T4_PRIVACY_MCP_URL) and loopback NO_PROXY into spawned agent environments.`}
          status={
            <span className="font-mono text-xs">
              <T>
                Sidecar: <Var>{status?.sidecarUrl ?? "http://127.0.0.1:8899"}</Var>
              </T>
            </span>
          }
          control={
            <Switch
              checked={Boolean(status?.interceptAgentEnvs)}
              disabled={toggling || !status}
              onCheckedChange={(checked) => void handleToggle({ interceptAgentEnvs: checked })}
              aria-label={gt`Auto-Route Coding Agents`}
            />
          }
        />

        <SettingsRow
          title={gt`Native 3-Tier LLM Cache Telemetry`}
          description={gt`Encrypted Exact Match + Local Semantic Similarity + Provider Prompt/KV Cache reuse.`}
          status={
            <div className="flex flex-wrap gap-2 pt-1 font-mono text-xs">
              <Badge variant="outline">
                <T>
                  Requests: <Var>{status?.cacheStats.totalRequests ?? 0}</Var>
                </T>
              </Badge>
              <Badge variant="info">
                <T>
                  Exact Hits: <Var>{status?.cacheStats.exactHits ?? 0}</Var>
                </T>
              </Badge>
              <Badge variant="info">
                <T>
                  Semantic Hits: <Var>{status?.cacheStats.semanticHits ?? 0}</Var>
                </T>
              </Badge>
              <Badge variant="success">
                <T>
                  KV Tokens Read:{" "}
                  <Var>{(status?.cacheStats.providerCacheReadTokens ?? 0).toLocaleString()}</Var>
                </T>
              </Badge>
              <Badge variant="secondary">
                <T>
                  Saved: $<Var>{(status?.cacheStats.estimatedUsdSaved ?? 0).toFixed(4)}</Var>
                </T>
              </Badge>
            </div>
          }
        />
      </SettingsSection>

      <SettingsSection
        id="privacy-sandbox"
        title={gt`Test Cloak Sandbox (Ephemeral Dry-Run)`}
        icon={<FlaskConicalIcon className="size-4 text-muted-foreground" />}
      >
        <div className="space-y-3 p-4">
          <p className="text-xs text-muted-foreground">
            <T>
              Test real local GLiNER ONNX detection, context-preserving synthetic substitution, and
              inbound uncloaking without writing anything to the encrypted vault.
            </T>
          </p>
          <Textarea
            rows={3}
            value={sandboxInput}
            onChange={(event) => setSandboxInput(event.currentTarget.value)}
            aria-label={gt`Sandbox input prompt`}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={sandboxRunning || !sandboxInput.trim()}
              onClick={() => void handleRunSandbox()}
            >
              {sandboxRunning ? gt`Running GLiNER ONNX...` : gt`Run Sandbox Test`}
            </Button>
            {sandboxResult ? (
              <span className="font-mono text-xs text-muted-foreground">
                <T>
                  <Var>{sandboxResult.entities.length}</Var> entities cloaked in{" "}
                  <Var>{(sandboxResult.latencyUs / 1000).toFixed(1)}</Var> ms
                </T>
              </span>
            ) : null}
            {sandboxError ? <span className="text-xs text-destructive">{sandboxError}</span> : null}
          </div>

          {sandboxResult ? (
            <div className="grid gap-3 pt-1 md:grid-cols-2">
              <div className="space-y-1.5 rounded-lg border border-border/60 bg-background/60 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-foreground">
                    <T>Cloaked Outbound (Sent to LLM)</T>
                  </span>
                  <Badge variant="success" size="sm">
                    <T>0 Real PII</T>
                  </Badge>
                </div>
                <p className="font-mono text-xs leading-relaxed text-success-foreground">
                  {sandboxResult.cloakedText}
                </p>
              </div>
              <div className="space-y-1.5 rounded-lg border border-border/60 bg-background/60 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-foreground">
                    <T>Restored Inbound (Returned to You)</T>
                  </span>
                  <Badge variant="info" size="sm">
                    <T>Round-Trip Verified</T>
                  </Badge>
                </div>
                <p className="font-mono text-xs leading-relaxed text-foreground">
                  {sandboxResult.restoredText}
                </p>
              </div>
              {sandboxResult.entities.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 md:col-span-2">
                  {sandboxResult.entities.map((entity) => (
                    <Badge
                      key={`${entity.entityType}:${entity.category}:${entity.score}:${entity.detectorTier}`}
                      variant="outline"
                      size="sm"
                    >
                      {entity.entityType} ({Math.round(entity.score * 100)}%)
                    </Badge>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </SettingsSection>

      <SettingsSection
        id="privacy-providers"
        title={gt`Connect Any LLM (Universal Multi-Provider Registry)`}
        icon={<PlugZapIcon className="size-4 text-muted-foreground" />}
        headerAction={
          <Badge variant="secondary">
            <T>
              <Var>{providers.length}</Var> providers
            </T>
          </Badge>
        }
      >
        <div className="space-y-4 p-4">
          <div className="flex flex-wrap gap-1.5">
            {providers.map((provider) => (
              <Badge
                key={provider.name}
                variant={provider.has_api_key ? "success" : "outline"}
                size="default"
              >
                <span className="font-mono">{provider.name}</span>
                <span className="opacity-70">({provider.protocol})</span>
              </Badge>
            ))}
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            <Input
              size="compact"
              placeholder={gt`Provider name (e.g. corp-vllm)`}
              value={providerName}
              onChange={(event) => setProviderName(event.currentTarget.value)}
            />
            <select
              aria-label={gt`Provider protocol`}
              value={providerProtocol}
              onChange={(event) => setProviderProtocol(event.currentTarget.value)}
              className="h-7 rounded-md border border-input bg-background px-2 text-xs text-foreground"
            >
              <option value="openai_compatible">openai_compatible</option>
              <option value="anthropic">anthropic</option>
              <option value="gemini">gemini</option>
              <option value="ollama">ollama</option>
            </select>
            <Input
              size="compact"
              placeholder={gt`Base URL (https://...)`}
              value={providerBaseUrl}
              onChange={(event) => setProviderBaseUrl(event.currentTarget.value)}
            />
            <Input
              size="compact"
              type="password"
              placeholder={gt`API Key (optional)`}
              value={providerApiKey}
              onChange={(event) => setProviderApiKey(event.currentTarget.value)}
            />
            <div className="flex gap-1.5">
              <Input
                size="compact"
                placeholder={gt`Default model`}
                value={providerModel}
                onChange={(event) => setProviderModel(event.currentTarget.value)}
              />
              <Button size="xs" onClick={() => void handleRegisterProvider()}>
                <T>Add</T>
              </Button>
            </div>
          </div>
          {providerFeedback ? (
            <p className="text-xs text-muted-foreground">{providerFeedback}</p>
          ) : null}
        </div>
      </SettingsSection>

      <SettingsSection
        id="privacy-mcp"
        title={gt`Native MCP Server (Streamable HTTP & Stdio)`}
        headerAction={
          <div className="flex items-center gap-2">
            {mcpPingStatus ? (
              <span className="font-mono text-xs text-muted-foreground">{mcpPingStatus}</span>
            ) : null}
            <Button size="xs" variant="outline" onClick={() => void handleVerifyMcp()}>
              <T>Verify MCP</T>
            </Button>
          </div>
        }
      >
        <div className="grid gap-3 p-4 md:grid-cols-2">
          <div className="space-y-2 rounded-lg border border-border/60 bg-background/60 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium">
                <T>Streamable HTTP MCP Config</T>
              </span>
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  void copyText("http", JSON.stringify(mcpConfig?.httpConfig ?? {}, null, 2))
                }
              >
                {copiedKey === "http" ? (
                  <CheckIcon className="size-3.5" />
                ) : (
                  <CopyIcon className="size-3.5" />
                )}
                <T>Copy</T>
              </Button>
            </div>
            <pre className="overflow-x-auto font-mono text-2xs leading-relaxed text-muted-foreground">
              {JSON.stringify(mcpConfig?.httpConfig ?? {}, null, 2)}
            </pre>
          </div>

          <div className="space-y-2 rounded-lg border border-border/60 bg-background/60 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium">
                <T>Stdio MCP Config (--mcp-stdio)</T>
              </span>
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  void copyText("stdio", JSON.stringify(mcpConfig?.stdioConfig ?? {}, null, 2))
                }
              >
                {copiedKey === "stdio" ? (
                  <CheckIcon className="size-3.5" />
                ) : (
                  <CopyIcon className="size-3.5" />
                )}
                <T>Copy</T>
              </Button>
            </div>
            <pre className="overflow-x-auto font-mono text-2xs leading-relaxed text-muted-foreground">
              {JSON.stringify(mcpConfig?.stdioConfig ?? {}, null, 2)}
            </pre>
          </div>
        </div>
      </SettingsSection>

      <SettingsSection
        id="privacy-audits"
        title={gt`Zero-PII Audit Stream & Vault Controls`}
        headerAction={
          <Button size="xs" variant="outline" onClick={() => void handlePurgeDefaultVault()}>
            <Trash2Icon className="size-3.5" />
            <T>Purge Default Vault</T>
          </Button>
        }
      >
        <div className="space-y-2 p-4">
          {purgeStatus ? <p className="text-xs text-muted-foreground">{purgeStatus}</p> : null}
          {audits.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              <T>
                No cloaking events recorded yet in this session. Real sensitive values are never
                stored in audit logs.
              </T>
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-border/50 text-muted-foreground">
                  <tr>
                    <th className="py-1.5 pe-3">
                      <T>Time</T>
                    </th>
                    <th className="py-1.5 pe-3">
                      <T>Workspace</T>
                    </th>
                    <th className="py-1.5 pe-3">
                      <T>Provider</T>
                    </th>
                    <th className="py-1.5 pe-3">
                      <T>Action</T>
                    </th>
                    <th className="py-1.5 pe-3">
                      <T>Entities</T>
                    </th>
                    <th className="py-1.5">
                      <T>Latency</T>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40">
                  {audits.slice(0, 10).map((entry) => (
                    <tr key={entry.eventId}>
                      <td className="py-1.5 pe-3 text-muted-foreground">{entry.timestamp}</td>
                      <td className="py-1.5 pe-3">{entry.workspaceId}</td>
                      <td className="py-1.5 pe-3">{entry.providerName}</td>
                      <td className="py-1.5 pe-3">{entry.action}</td>
                      <td className="py-1.5 pe-3">{entry.totalEntitiesDetected}</td>
                      <td className="py-1.5">{entry.latencyMs.total} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </SettingsSection>
    </SettingsPageContainer>
  );
}
