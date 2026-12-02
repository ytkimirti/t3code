import { Schema } from "effect";
import { useGT } from "gt-react";
import { BriefcaseBusinessIcon } from "lucide-react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { ProjectFavicon } from "../ProjectFavicon";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

const HIDE_UPSTASH_KEY = "t3code:sidebar:hide-upstash";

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

/** The `upstash` folder's own project, so the icon does not follow sidebar order. */
export function pickUpstashIconGroup<T extends ProjectGroup>(groups: readonly T[]): T | null {
  return (
    groups.find((group) => /(^|[\\/])upstash[\\/]?$/i.test(group.workspaceRoot)) ??
    groups.find(isUpstashProjectGroup) ??
    null
  );
}

export function useHideUpstash() {
  return useLocalStorage(HIDE_UPSTASH_KEY, false, Schema.Boolean);
}

/**
 * Hiding Upstash scopes the sidebar to every other project, as picking them all
 * in the project menu would. A project chosen in that menu wins over it.
 */
export function projectsShownWhileHidingUpstash<T extends ScopableProject>(
  hidden: boolean,
  projects: readonly T[],
): T[] | null {
  if (!hidden || !projects.some((project) => isUpstashWorkspaceRoot(project.workspaceRoot))) {
    return null;
  }
  return projects.filter((project) => !isUpstashWorkspaceRoot(project.workspaceRoot));
}

export function HideUpstashButton(props: {
  readonly hidden: boolean;
  readonly project: SidebarProjectSnapshot | null;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const { hidden, project, onToggle } = props;
  return (
    <SidebarHeaderIconButton
      label={gt("Hide Upstash threads")}
      tooltip={hidden ? gt("Upstash threads hidden: click to show") : gt("Hide Upstash threads")}
      aria-pressed={hidden}
      onClick={onToggle}
    >
      <span className={cn("relative flex shrink-0", hidden && "opacity-45 grayscale")}>
        {project ? (
          <ProjectFavicon project={project} className="size-4" />
        ) : (
          <BriefcaseBusinessIcon className="size-4" />
        )}
        {hidden ? (
          <span
            aria-hidden
            className="pointer-events-none absolute left-1/2 top-1/2 h-[1.5px] w-[130%] -translate-1/2 -rotate-45 rounded-full bg-current"
          />
        ) : null}
      </span>
    </SidebarHeaderIconButton>
  );
}
