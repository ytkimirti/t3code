import { Schema } from "effect";
import { useGT } from "gt-react";
import { BriefcaseBusinessIcon, EyeOffIcon } from "lucide-react";
import { useEffect, useEffectEvent } from "react";
import { isMacPlatform } from "@t3tools/shared/keybindings";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { formatShortcutLabel } from "../../keybindings";
import { cn } from "~/lib/utils";
import { ProjectFavicon } from "../ProjectFavicon";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

const HIDE_UPSTASH_KEY = "t3code:sidebar:hide-upstash";
const ONLY_UPSTASH_KEY = "t3code:sidebar:only-upstash";

/** `hide`: every project but Upstash. `only`: Upstash projects alone. */
export type UpstashFilter = "all" | "hide" | "only";

interface ScopableProject {
  readonly environmentId: string;
  readonly id: string;
  readonly workspaceRoot: string;
}

/** Work projects: any project whose folder sits inside an `upstash` folder. */
export function isUpstashWorkspaceRoot(workspaceRoot: string): boolean {
  return /(^|[\\/])upstash([\\/]|$)/i.test(workspaceRoot);
}

interface ProjectGroup {
  readonly workspaceRoot: string;
  readonly memberProjects: readonly { readonly workspaceRoot: string }[];
}

export function isUpstashProjectGroup(group: ProjectGroup): boolean {
  return (
    group.memberProjects.length > 0 &&
    group.memberProjects.every((member) => isUpstashWorkspaceRoot(member.workspaceRoot))
  );
}

/** A folder stays while the filter shows any of its projects. */
export function upstashFilterShowsGroup(filter: UpstashFilter, group: ProjectGroup): boolean {
  if (filter === "hide") return !isUpstashProjectGroup(group);
  if (filter === "only") {
    return group.memberProjects.some((member) => isUpstashWorkspaceRoot(member.workspaceRoot));
  }
  return true;
}

export function upstashFilterHidesRoot(filter: UpstashFilter, workspaceRoot: string): boolean {
  if (filter === "all") return false;
  return isUpstashWorkspaceRoot(workspaceRoot) === (filter === "hide");
}

/** The `upstash` folder's own project, so the icon does not follow sidebar order. */
export function pickUpstashIconGroup<T extends ProjectGroup>(groups: readonly T[]): T | null {
  return (
    groups.find((group) => /(^|[\\/])upstash[\\/]?$/i.test(group.workspaceRoot)) ??
    groups.find(isUpstashProjectGroup) ??
    null
  );
}

/** Two stored flags, so the hide setting saved before `only` existed carries over. */
export function useUpstashFilter(): [UpstashFilter, (filter: UpstashFilter) => void] {
  const [hide, setHide] = useLocalStorage(HIDE_UPSTASH_KEY, false, Schema.Boolean);
  const [only, setOnly] = useLocalStorage(ONLY_UPSTASH_KEY, false, Schema.Boolean);
  const filter: UpstashFilter = hide ? "hide" : only ? "only" : "all";
  const setFilter = (next: UpstashFilter) => {
    setHide(next === "hide");
    setOnly(next === "only");
  };
  return [filter, setFilter];
}

/**
 * The filter scopes the sidebar to the projects it shows, as picking them all in
 * the project menu would. A project chosen in that menu wins over it. Null when
 * the filter would show every project.
 */
export function projectsShownByUpstashFilter<T extends ScopableProject>(
  filter: UpstashFilter,
  projects: readonly T[],
): T[] | null {
  if (filter === "all") return null;
  const shown = projects.filter(
    (project) => !upstashFilterHidesRoot(filter, project.workspaceRoot),
  );
  return shown.length === projects.length ? null : shown;
}

/** Mod+Alt+U: only Upstash. Mod+Alt+Shift+U: hide Upstash. Pressing the active one shows all. */
export function upstashFilterFromShortcut(
  event: Pick<
    KeyboardEvent,
    "code" | "altKey" | "shiftKey" | "metaKey" | "ctrlKey" | "repeat" | "getModifierState"
  >,
  mac: boolean,
): Exclude<UpstashFilter, "all"> | null {
  const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (event.code !== "KeyU" || !event.altKey || !mod || event.repeat) return null;
  // Windows reports AltGr as Ctrl+Alt, and AltGr+U types a character on some layouts.
  if (event.getModifierState("AltGraph")) return null;
  return event.shiftKey ? "hide" : "only";
}

const shortcutLabel = (shiftKey: boolean) =>
  formatShortcutLabel({
    key: "u",
    modKey: true,
    altKey: true,
    shiftKey,
    ctrlKey: false,
    metaKey: false,
  });

export function UpstashFilterButtons(props: {
  readonly filter: UpstashFilter;
  readonly project: SidebarProjectSnapshot | null;
  readonly onChange: (filter: UpstashFilter) => void;
}) {
  const gt = useGT();
  const { filter, project, onChange } = props;
  const hidden = filter === "hide";
  const only = filter === "only";
  const toggle = (next: UpstashFilter) => onChange(filter === next ? "all" : next);
  const onShortcut = useEffectEvent((next: UpstashFilter) => toggle(next));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keyboard shortcut listener
  useEffect(() => {
    const mac = isMacPlatform(navigator.platform);
    const onKeyDown = (event: KeyboardEvent) => {
      const next = upstashFilterFromShortcut(event, mac);
      if (next === null) return;
      event.preventDefault();
      event.stopPropagation();
      onShortcut(next);
    };
    // Capture phase: the terminal stops propagation of keys it encodes as shell input.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
  return (
    <>
      <SidebarHeaderIconButton
        label={gt("Show only Upstash threads")}
        tooltip={
          only
            ? gt("Only Upstash threads shown: click to show all ({shortcut})", {
                shortcut: shortcutLabel(false),
              })
            : gt("Show only Upstash threads ({shortcut})", { shortcut: shortcutLabel(false) })
        }
        aria-pressed={only}
        onClick={() => toggle("only")}
      >
        <span
          className={cn(
            "flex shrink-0 rounded-sm p-0.5",
            only && "bg-primary text-primary-foreground",
          )}
        >
          <BriefcaseBusinessIcon className="size-4" />
        </span>
      </SidebarHeaderIconButton>
      <SidebarHeaderIconButton
        label={gt("Hide Upstash threads")}
        tooltip={
          hidden
            ? gt("Upstash threads hidden: click to show ({shortcut})", {
                shortcut: shortcutLabel(true),
              })
            : gt("Hide Upstash threads ({shortcut})", { shortcut: shortcutLabel(true) })
        }
        aria-pressed={hidden}
        onClick={() => toggle("hide")}
      >
        <span className={cn("relative flex shrink-0", hidden && "opacity-45 grayscale")}>
          {project ? (
            <ProjectFavicon project={project} className="size-4" />
          ) : (
            <EyeOffIcon className="size-4" />
          )}
          {hidden ? (
            <span
              aria-hidden
              className="pointer-events-none absolute left-1/2 top-1/2 h-[1.5px] w-[130%] -translate-1/2 -rotate-45 rounded-full bg-current"
            />
          ) : null}
        </span>
      </SidebarHeaderIconButton>
    </>
  );
}
