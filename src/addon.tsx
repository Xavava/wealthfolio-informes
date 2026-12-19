import type { AddonContext, AddonEnableFunction } from "@wealthfolio/addon-sdk";
import { InformesPage } from "./pages/InformesPage";

// Wealthfolio mounts the route's component itself, without the add-on context:
// it is kept here when the add-on starts. It only runs when its page is opened.
let addonCtx: AddonContext | undefined;

const InformesRoute = () => <InformesPage api={addonCtx!.api} />;

const enable: AddonEnableFunction = (ctx) => {
  addonCtx = ctx;

  // The id must match `contributes.routes[].id` in manifest.json.
  ctx.router.add({
    id: "informes-pdf",
    path: "/addons/informes-pdf",
    component: InformesRoute,
  });

  ctx.onDisable(() => {
    addonCtx = undefined;
  });
};

export default enable;
