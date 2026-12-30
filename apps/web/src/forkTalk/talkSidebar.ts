import { useAtomValue } from "@effect/atom-react";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import * as Atom from "effect/reactivity/Atom";

import { resolveBackgroundThreadRequest } from "../components/backgroundThreadAnnouncement";
import { environmentProjects } from "../state/projects";
import { environmentThreadShells } from "../state/threads";
import type { SidebarThreadSummary } from "../types";
import { findTalkProject } from "./talkThread";

interface Project {
  readonly environmentId: string;
  readonly id: string;
  readonly title: string;
}

type Thread = Pick<SidebarThreadSummary, "environmentId" | "id" | "projectId" | "delegatedFrom">;

const inProject = (thread: Thread, project: Project) =>
  thread.projectId === project.id && thread.environmentId === project.environmentId;

const keyOf = (thread: Thread) =>
  threadKey({ environmentId: thread.environmentId, threadId: thread.id });

/** Talk has its own button, so the sidebar lists neither its project nor its threads. */
export function withoutTalkProjects<
  P extends Project,
  G extends { readonly memberProjects: ReadonlyArray<Project> },
>(projects: ReadonlyArray<P>, groups: ReadonlyArray<G>) {
  const talk = findTalkProject(projects);
  if (!talk) return { projects, groups };
  const isTalk = (project: Project) =>
    project.id === talk.id && project.environmentId === talk.environmentId;
  return {
    projects: projects.filter((project) => !isTalk(project)),
    groups: groups.filter((group) => !group.memberProjects.every(isTalk)),
  };
}

/** Work Talk delegated has no parent row to sit under, so it is listed on its own. */
export function withoutTalkThreads<T extends Thread>(
  projects: ReadonlyArray<Project>,
  threads: ReadonlyArray<T>,
  delegatedUnderParent: ReadonlySet<string>,
) {
  const talk = findTalkProject(projects);
  if (!talk) return { threads, delegatedUnderParent };
  const hidden = new Set(threads.filter((thread) => inProject(thread, talk)).map(keyOf));
  if (hidden.size === 0) return { threads, delegatedUnderParent };
  const listed = threads.filter((thread) => !hidden.has(keyOf(thread)));
  const orphans = new Set(
    listed
      .filter(({ delegatedFrom }) => delegatedFrom && hidden.has(threadKey(delegatedFrom)))
      .map(keyOf),
  );
  return {
    threads: listed,
    delegatedUnderParent:
      orphans.size === 0
        ? delegatedUnderParent
        : new Set([...delegatedUnderParent].filter((key) => !orphans.has(key))),
  };
}

/** The Talk thread that waits for an approval or an answer, which no sidebar row shows. */
export function waitingTalkThread(
  projects: ReadonlyArray<Project>,
  threads: ReadonlyArray<SidebarThreadSummary>,
): string | null {
  const talk = findTalkProject(projects);
  const waiting =
    talk &&
    threads.find(
      (thread) =>
        inProject(thread, talk) &&
        thread.archivedAt === null &&
        isListedThreadLineage(thread.lineage) &&
        resolveBackgroundThreadRequest(thread).request !== null,
    );
  return waiting ? keyOf(waiting) : null;
}

const waitingTalkThreadAtom = Atom.make((get) =>
  waitingTalkThread(
    get(environmentProjects.projectsAtom),
    get(environmentThreadShells.quietThreadShellsAtom),
  ),
);

export function useWaitingTalkThread(): ScopedThreadRef | null {
  const key = useAtomValue(waitingTalkThreadAtom);
  return key === null ? null : parseThreadKey(key);
}
