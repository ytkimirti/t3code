import { describe, expect, it } from "vite-plus/test";

import { threadKey } from "@t3tools/client-runtime/state/entities";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { SidebarThreadSummary } from "../types";
import { waitingTalkThread, withoutTalkProjects, withoutTalkThreads } from "./talkSidebar";

const project = (id: string, title: string, environmentId = "mac") => ({
  id,
  title,
  environmentId,
});
const key = (id: string) =>
  threadKey({ environmentId: EnvironmentId.make("mac"), threadId: ThreadId.make(id) });
const talk = project("talk", "Talk");
const app = project("app", "App");
const projects = [app, talk];

const thread = (id: string, projectId: string, extra: object = {}) =>
  ({
    id,
    projectId,
    environmentId: "mac",
    archivedAt: null,
    lineage: { parentThreadId: null, relationshipToParent: null },
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    source: { pendingRuntimeRequest: null },
    ...extra,
  }) as unknown as SidebarThreadSummary;

describe("withoutTalkProjects", () => {
  it("takes out Talk's project, and only a folder that holds nothing else", () => {
    const own = { memberProjects: [talk] };
    const shared = { memberProjects: [talk, app] };
    expect(withoutTalkProjects(projects, [own, shared])).toEqual({
      projects: [app],
      groups: [shared],
    });
  });

  it("keeps a project another computer has under the same id", () => {
    const other = project("talk", "Notes", "dev");
    expect(withoutTalkProjects([talk, other], []).projects).toEqual([other]);
  });

  it("changes nothing without a Talk project", () => {
    const groups = [{ memberProjects: [app] }];
    expect(withoutTalkProjects([app], groups)).toEqual({ projects: [app], groups });
  });
});

describe("withoutTalkThreads", () => {
  it("hides the conversation and lists the work it delegated on its own", () => {
    const from = (threadId: string) => ({ delegatedFrom: { environmentId: "mac", threadId } });
    const threads = [
      thread("chat", "talk"),
      thread("job", "app", from("chat")),
      thread("part", "app", from("job")),
    ];
    const listed = withoutTalkThreads(projects, threads, new Set([key("job"), key("part")]));
    expect(listed.threads.map(({ id }) => id)).toEqual(["job", "part"]);
    expect([...listed.delegatedUnderParent]).toEqual([key("part")]);
  });
});

describe("waitingTalkThread", () => {
  const asks = { hasPendingUserInput: true };

  it("finds a question or an approval in Talk only", () => {
    expect(waitingTalkThread(projects, [thread("a", "app", asks), thread("b", "talk")])).toBeNull();
    expect(waitingTalkThread(projects, [thread("b", "talk", asks)])).toBe(key("b"));
    expect(waitingTalkThread(projects, [thread("b", "talk", { hasPendingApprovals: true })])).toBe(
      key("b"),
    );
    expect(
      waitingTalkThread(projects, [thread("b", "talk", { pendingSubagentRequest: "approval" })]),
    ).toBe(key("b"));
  });

  it("ignores archived conversations and threads shown under their parent", () => {
    const archived = { ...asks, archivedAt: "2026-12-30T11:00:00Z" };
    const child = {
      ...asks,
      lineage: { parentThreadId: "b", relationshipToParent: "subagent" },
    };
    expect(
      waitingTalkThread(projects, [thread("a", "talk", archived), thread("c", "talk", child)]),
    ).toBeNull();
  });
});
