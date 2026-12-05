import { createFileRoute } from "@tanstack/react-router";
import { PrivacyRouterSettingsPanel } from "../components/settings/PrivacyRouterSettings";

export const Route = createFileRoute("/_chat/settings/privacy")({
  component: PrivacyRouterSettingsPanel,
});
