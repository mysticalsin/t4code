import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ShieldCheckIcon, ShieldOffIcon } from "lucide-react";

import { Badge } from "../ui/badge";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

interface ZdsBadgeState {
  readonly ready: boolean;
  readonly enabled: boolean;
  readonly modelId: string;
}

export function PrivacyShieldPill() {
  const gt = useGT();
  const navigate = useNavigate();
  const [state, setState] = useState<ZdsBadgeState | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- single status probe on mount for header ZDS shield indicator
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/privacy-router/status", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            initialized?: boolean;
            enabled?: boolean;
            detector?: { ready?: boolean; modelId?: string };
          } | null,
        ) => {
          if (!data) return;
          setState({
            ready: Boolean(data.initialized && data.detector?.ready),
            enabled: Boolean(data.enabled),
            modelId: String(data.detector?.modelId ?? "gliner-pii-fp16"),
          });
        },
      )
      .catch(() => {
        setState(null);
      });
    return () => controller.abort();
  }, []);

  if (state === null) return null;

  const active = state.ready && state.enabled;
  return (
    <SharedTooltipTrigger
      render={
        <Badge
          render={
            <button
              type="button"
              aria-label={gt`Open T4 Zero Data Sending privacy settings`}
              onClick={() => void navigate({ to: "/settings/privacy" })}
            />
          }
          variant={active ? "success" : "warning"}
          size="sm"
        />
      }
      label={
        active
          ? gt`Zero Data Sending active (${{ model: state.modelId }}) - click to configure`
          : gt`Zero Data Sending standby - click to configure`
      }
    >
      {active ? <ShieldCheckIcon /> : <ShieldOffIcon />}
      <span>{active ? gt`ZDS Active` : gt`ZDS Off`}</span>
    </SharedTooltipTrigger>
  );
}
