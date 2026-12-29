import { isMacPlatform } from "@t3tools/shared/keybindingMatching";
import { useGT } from "gt-react";
import { AudioLinesIcon } from "lucide-react";

import { useTalk } from "../../forkTalk/talkSession";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem, useSidebar } from "../ui/sidebar";
import { useOpenTalk } from "./useOpenTalk";

/** Fork: sidebar button that starts the spoken conversation and shows its thread. */
export function ForkTalkSidebarItem() {
  const gt = useGT();
  const on = useTalk().status !== "off";
  const openTalk = useOpenTalk();
  const { isMobile, setOpenMobile } = useSidebar();
  const label = gt({ context: "spoken conversation with the agent" })`Talk`;
  const shortcut = isMacPlatform(navigator.platform) ? "⌃⇧Space" : "Ctrl+Shift+Space";
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton
            aria-label={label}
            aria-pressed={on}
            onClick={() => {
              if (isMobile) setOpenMobile(false);
              openTalk();
            }}
            size="icon"
          >
            <AudioLinesIcon />
          </SidebarMenuButton>
        }
        label={`${label} (${shortcut})`}
      />
      {on ? (
        <span
          aria-hidden
          className="pointer-events-none absolute right-1 top-1 size-2 rounded-full bg-primary ring-2 ring-sidebar"
        />
      ) : null}
    </SidebarMenuItem>
  );
}
