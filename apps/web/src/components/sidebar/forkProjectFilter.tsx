import { Schema } from "effect";
import { useGT } from "gt-react";
import { HouseIcon, LayersIcon } from "lucide-react";
import { useEffect, useEffectEvent, type ReactNode } from "react";
import { isMacPlatform } from "@t3tools/shared/keybindings";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { formatShortcutLabel } from "../../keybindings";
import { cn } from "~/lib/utils";
import { ProjectFavicon } from "../ProjectFavicon";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuShortcut,
  MenuTrigger,
} from "../ui/menu";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

const PROJECT_FILTER_KEY = "t3code:sidebar:project-filter";

const ProjectFilterSchema = Schema.Literals(["all", "upstash", "cascode", "other"]);
/** `other`: every project outside the Upstash and Cascode folders. */
export type ProjectFilter = typeof ProjectFilterSchema.Type;
export type ProjectArea = Exclude<ProjectFilter, "all" | "other">;

interface ScopableProject {
  readonly environmentId: string;
  readonly id: string;
  readonly workspaceRoot: string;
}

interface ProjectGroup {
  readonly workspaceRoot: string;
  readonly memberProjects: readonly { readonly workspaceRoot: string }[];
}

/** Work projects: any project whose folder sits inside an `upstash` or `cascode` folder. */
export function projectAreaOfRoot(workspaceRoot: string): ProjectArea | null {
  if (/(^|[\\/])upstash([\\/]|$)/i.test(workspaceRoot)) return "upstash";
  if (/(^|[\\/])cascode([\\/]|$)/i.test(workspaceRoot)) return "cascode";
  return null;
}

export function projectFilterHidesRoot(filter: ProjectFilter, workspaceRoot: string): boolean {
  if (filter === "all") return false;
  const area = projectAreaOfRoot(workspaceRoot);
  return filter === "other" ? area !== null : area !== filter;
}

/** A folder stays while the filter shows any of its projects. */
export function projectFilterShowsGroup(filter: ProjectFilter, group: ProjectGroup): boolean {
  return group.memberProjects.some(
    (member) => !projectFilterHidesRoot(filter, member.workspaceRoot),
  );
}

/** The area folder's own project, so the icon does not follow sidebar order. */
export function pickAreaIconGroup<T extends ProjectGroup>(
  groups: readonly T[],
  area: ProjectArea,
): T | null {
  const ownRoot = new RegExp(`(^|[\\\\/])${area}[\\\\/]?$`, "i");
  return (
    groups.find((group) => ownRoot.test(group.workspaceRoot)) ??
    groups.find(
      (group) =>
        group.memberProjects.length > 0 &&
        group.memberProjects.every((member) => projectAreaOfRoot(member.workspaceRoot) === area),
    ) ??
    null
  );
}

export function useProjectFilter() {
  return useLocalStorage(PROJECT_FILTER_KEY, "all", ProjectFilterSchema);
}

/**
 * The filter scopes the sidebar to the projects it shows, as picking them all in
 * the project menu would. A project chosen in that menu wins over it. Null when
 * the filter would show every project.
 */
export function projectsShownByFilter<T extends ScopableProject>(
  filter: ProjectFilter,
  projects: readonly T[],
): T[] | null {
  if (filter === "all") return null;
  const shown = projects.filter(
    (project) => !projectFilterHidesRoot(filter, project.workspaceRoot),
  );
  return shown.length === projects.length ? null : shown;
}

const SHORTCUT_CODES: Record<string, ProjectFilter> = {
  Digit1: "upstash",
  Digit2: "cascode",
  Digit3: "other",
  Digit0: "all",
};

/**
 * 1, 2, 3 pick Upstash, Cascode, Others and 0 shows every project: Ctrl+Shift on macOS,
 * beside the Ctrl+Shift thread keys. Elsewhere Ctrl+Shift+digit picks the usage period and
 * Ctrl+Alt is AltGr on Windows, so Alt+Shift.
 */
export function projectFilterFromShortcut(
  event: Pick<
    KeyboardEvent,
    "code" | "altKey" | "shiftKey" | "metaKey" | "ctrlKey" | "repeat" | "getModifierState"
  >,
  mac: boolean,
): ProjectFilter | null {
  const chord = mac ? event.ctrlKey && !event.altKey : event.altKey && !event.ctrlKey;
  if (!chord || !event.shiftKey || event.metaKey || event.repeat) return null;
  // Windows reports AltGr as Ctrl+Alt.
  if (event.getModifierState("AltGraph")) return null;
  return SHORTCUT_CODES[event.code] ?? null;
}

const shortcutLabel = (key: string, mac: boolean) =>
  formatShortcutLabel({
    key,
    modKey: false,
    altKey: !mac,
    shiftKey: true,
    ctrlKey: mac,
    metaKey: false,
  });

export function ProjectFilterMenu(props: {
  readonly filter: ProjectFilter;
  readonly upstashProject: SidebarProjectSnapshot | null;
  readonly cascodeProject: SidebarProjectSnapshot | null;
  readonly onChange: (filter: ProjectFilter) => void;
}) {
  const gt = useGT();
  const { filter, upstashProject, cascodeProject, onChange } = props;
  // The current area's key again shows every project.
  const onShortcut = useEffectEvent((next: ProjectFilter) =>
    onChange(filter === next ? "all" : next),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keyboard shortcut listener
  useEffect(() => {
    const macKeys = isMacPlatform(navigator.platform);
    const onKeyDown = (event: KeyboardEvent) => {
      const next = projectFilterFromShortcut(event, macKeys);
      if (next === null) return;
      event.preventDefault();
      event.stopPropagation();
      onShortcut(next);
    };
    // Capture phase: the terminal stops propagation of keys it encodes as shell input.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const mac = isMacPlatform(navigator.platform);
  const areaIcon = (project: SidebarProjectSnapshot | null, fallback: string) =>
    project ? (
      <ProjectFavicon project={project} className="size-4" />
    ) : (
      <span className="flex size-4 items-center justify-center text-3xs font-semibold">
        {fallback}
      </span>
    );
  const options: readonly {
    value: ProjectFilter;
    label: string;
    icon: ReactNode;
    shortcut: string | null;
  }[] = [
    {
      value: "all",
      label: gt("All projects"),
      icon: <LayersIcon className="size-4" />,
      shortcut: shortcutLabel("0", mac),
    },
    {
      value: "upstash",
      label: gt("Upstash"),
      icon: areaIcon(upstashProject, "U"),
      shortcut: shortcutLabel("1", mac),
    },
    {
      value: "cascode",
      label: gt("Cascode"),
      icon: areaIcon(cascodeProject, "C"),
      shortcut: shortcutLabel("2", mac),
    },
    {
      value: "other",
      label: gt("Everything else"),
      icon: <HouseIcon className="size-4" />,
      shortcut: shortcutLabel("3", mac),
    },
  ];
  const current = options.find((option) => option.value === filter) ?? options[0]!;
  return (
    <Menu>
      <MenuTrigger
        render={
          <SidebarHeaderIconButton
            label={gt("Threads from: {area}", { area: current.label })}
            tooltip={gt("Showing: {area}", { area: current.label })}
          />
        }
      >
        <span
          className={cn(
            "flex shrink-0 rounded-sm p-0.5",
            filter !== "all" && "bg-primary text-primary-foreground",
          )}
        >
          {current.icon}
        </span>
      </MenuTrigger>
      {/* Focus never returns to the trigger: there, arrow keys reopen the menu instead of leaving it. */}
      <MenuPopup side="bottom" align="end" finalFocus={false}>
        <MenuRadioGroup value={filter} onValueChange={(next) => onChange(next as ProjectFilter)}>
          {options.map((option) => (
            <MenuRadioItem key={option.value} value={option.value} closeOnClick>
              <span className="flex min-w-0 items-center gap-2">
                {option.icon}
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {option.shortcut ? <MenuShortcut>{option.shortcut}</MenuShortcut> : null}
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
