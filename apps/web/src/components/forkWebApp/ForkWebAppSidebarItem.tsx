import { AppWindowIcon } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";

import {
  FORK_WEB_APP_PATH,
  forkWebAppOrigin,
  forkWebAppToggleLabel,
  useForkWebAppBadge,
  useForkWebAppConfig,
} from "../../forkWebApp";
import { SidebarMenuButton, SidebarMenuItem, useSidebar } from "../ui/sidebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** Fork: sidebar button for the web app page, with the page's unread count. */
export function ForkWebAppSidebarItem() {
  const [config] = useForkWebAppConfig();
  const badge = useForkWebAppBadge();
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  if (forkWebAppOrigin(config.url) === null) return null;
  const name = config.name.trim() || gt("Web app");
  const label = badge > 0 ? `${name} (${badge})` : name;
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton
            aria-label={label}
            onClick={() => {
              if (isMobile) setOpenMobile(false);
              void navigate({ to: FORK_WEB_APP_PATH });
            }}
            size="icon"
          >
            <AppWindowIcon />
          </SidebarMenuButton>
        }
        label={`${label} (${forkWebAppToggleLabel(navigator.platform)})`}
      />
      {/* Beside the button, which clips its overflow. */}
      {badge > 0 ? (
        <span className="pointer-events-none absolute top-0 right-0 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-3xs font-semibold leading-none text-primary-foreground tabular-nums">
          {badge > 9 ? "9+" : badge}
        </span>
      ) : null}
    </SidebarMenuItem>
  );
}
