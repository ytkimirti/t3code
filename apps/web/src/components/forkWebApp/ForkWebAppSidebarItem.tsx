import { AppWindowIcon, ChevronRightIcon, LoaderCircleIcon, PlusIcon } from "lucide-react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState } from "react";

import {
  FORK_WEB_APP_PATH,
  forkWebAppIconCandidates,
  forkWebAppOrigin,
  forkWebAppToggleLabel,
  useForkWebAppBadge,
  useWebChats,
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
  const name = config.name.trim() || gt`Web app`;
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
            <ForkWebAppIcon key={config.url} url={config.url} />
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

/** The page's own icon, trying each candidate in turn; the generic window icon until one loads. */
function ForkWebAppIcon({ url }: { url: string }) {
  const [failed, setFailed] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const src = forkWebAppIconCandidates(url)[failed];
  return (
    <>
      {loaded ? null : <AppWindowIcon />}
      {src === undefined ? null : (
        <img
          alt=""
          className={loaded ? "size-4 shrink-0 rounded-sm object-contain grayscale" : "hidden"}
          onError={() => setFailed((count) => count + 1)}
          onLoad={() => setLoaded(true)}
          src={src}
        />
      )}
    </>
  );
}

export function ForkWebChatGroup() {
  const list = useWebChats();
  const [config] = useForkWebAppConfig();
  const active = useLocation({ select: (location) => location.pathname === FORK_WEB_APP_PATH });
  const [collapsed, setCollapsed] = useState<boolean | null>(null);
  const open = collapsed === null ? active : !collapsed;
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  const gt = useGT();
  if (!list) return null;
  const unread = list.chats.filter((c) => c.unread).length;
  const show = (id?: string) => {
    setCollapsed(false);
    if (isMobile) setOpenMobile(false);
    list.port.postMessage(id === undefined ? { type: "new" } : { type: "open", id }, []);
    void navigate({ to: FORK_WEB_APP_PATH }).then(() => list.frame.focus());
  };
  return (
    <section className="mb-1 shrink-0">
      <div className="flex items-center">
        <button
          type="button"
          className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-expanded={open}
          onClick={() => setCollapsed(open)}
        >
          <ChevronRightIcon className={open ? "size-3 rotate-90" : "size-3"} />
          <ForkWebAppIcon key={config.url} url={config.url} />
          <span className="truncate">{config.name.trim() || gt`Web app`}</span>
          {unread > 0 && (
            <span className="ml-auto rounded-full bg-primary/10 px-1.5 text-2xs tabular-nums text-primary">
              {unread}
            </span>
          )}
        </button>
        <button
          type="button"
          aria-label={gt`New chat`}
          onClick={() => show()}
          className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <PlusIcon className="size-3.5" />
        </button>
      </div>
      {open && (
        <div className="ml-3 max-h-[28vh] overflow-y-auto border-l border-sidebar-border pl-1">
          {list.chats.map((chat) => (
            <button
              key={chat.id}
              type="button"
              aria-current={active && chat.id === list.current ? "page" : undefined}
              onClick={() => show(chat.id)}
              className="flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-start text-xs text-sidebar-foreground hover:bg-accent aria-[current=page]:bg-accent"
            >
              <span
                className={chat.unread ? "flex-1 truncate font-semibold" : "flex-1 truncate"}
                dir="auto"
              >
                {chat.title}
              </span>
              {chat.busy && (
                <LoaderCircleIcon
                  className="size-3 shrink-0 animate-spin text-muted-foreground"
                  aria-label={gt`Working`}
                />
              )}
              {chat.unread && (
                <span
                  role="img"
                  aria-label={gt`Unread`}
                  className="size-1.5 shrink-0 rounded-full bg-primary"
                />
              )}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
