import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import { AudioLinesIcon } from "lucide-react";
import type { MouseEvent } from "react";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../contextMenuSource";
import { readTalkThread, toggleTalk, useTalk } from "../../forkTalk/talkSession";
import { useWaitingTalkThread } from "../../forkTalk/talkSidebar";
import { shortcutLabelForCommand } from "../../keybindings";
import { readLocalApi } from "../../localApi";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem, useSidebar } from "../ui/sidebar";
import { useShowTalkThread } from "./talkControls";

/** Fork: sidebar button that turns the spoken conversation on and off; its menu shows the thread. */
export function ForkTalkSidebarItem() {
  const gt = useGT();
  const on = useTalk().status !== "off";
  const waiting = useWaitingTalkThread() !== null;
  const showTalk = useShowTalkThread();
  const { isMobile, setOpenMobile } = useSidebar();
  const label = gt({ context: "spoken conversation with the agent" })`Talk`;
  const shortcut = shortcutLabelForCommand(
    useAtomValue(primaryServerKeybindingsAtom),
    "talk.toggle",
  );
  const closeSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };
  const openMenu = async (event: MouseEvent) => {
    event.preventDefault();
    if (!waiting && !readTalkThread()) return;
    const picked = await readLocalApi()?.contextMenu.show(
      [{ id: "open", label: gt`Open conversation` }],
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (picked !== "open") return;
    closeSidebar();
    showTalk();
  };
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton
            aria-label={waiting ? `${label}: ${gt`Talk needs your answer`}` : label}
            aria-pressed={on}
            onClick={() => {
              closeSidebar();
              toggleTalk();
            }}
            onContextMenu={(event) => void openMenu(event)}
            onKeyDown={openContextMenuFromKeyboard}
            size="icon"
          >
            <AudioLinesIcon />
          </SidebarMenuButton>
        }
        label={waiting ? gt`Talk needs your answer` : shortcut ? `${label} (${shortcut})` : label}
      />
      {on || waiting ? (
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute right-1 top-1 size-2 rounded-full ring-2 ring-sidebar",
            waiting ? "bg-warning" : "bg-primary",
          )}
        />
      ) : null}
    </SidebarMenuItem>
  );
}
