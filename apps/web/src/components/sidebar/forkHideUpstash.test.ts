import { describe, expect, it } from "vite-plus/test";

import {
  isUpstashProjectGroup,
  isUpstashWorkspaceRoot,
  pickUpstashIconGroup,
  projectsShownWhileHidingUpstash,
} from "./forkHideUpstash";

const project = (id: string, workspaceRoot: string) => ({
  environmentId: "env",
  id,
  workspaceRoot,
});

const group = (workspaceRoot: string, ...memberRoots: string[]) => ({
  workspaceRoot,
  memberProjects: (memberRoots.length > 0 ? memberRoots : [workspaceRoot]).map((root) => ({
    workspaceRoot: root,
  })),
});

describe("forkHideUpstash", () => {
  it("matches only a whole upstash folder segment", () => {
    expect(isUpstashWorkspaceRoot("/home/yusuf/proj/upstash")).toBe(true);
    expect(isUpstashWorkspaceRoot("/home/yusuf/proj/upstash/os")).toBe(true);
    expect(isUpstashWorkspaceRoot("C:\\work\\Upstash\\docs")).toBe(true);
    expect(isUpstashWorkspaceRoot("/home/yusuf/proj/upstash-notes")).toBe(false);
    expect(isUpstashWorkspaceRoot("/home/yusuf/proj")).toBe(false);
  });

  it("shows every other project only while hidden and an Upstash project exists", () => {
    const projects = [
      project("work", "/proj/upstash"),
      project("os", "/proj/upstash/os"),
      project("home", "/proj"),
    ];
    expect(projectsShownWhileHidingUpstash(true, projects)).toEqual([projects[2]]);
    expect(projectsShownWhileHidingUpstash(false, projects)).toBeNull();
    expect(projectsShownWhileHidingUpstash(true, [project("home", "/proj")])).toBeNull();
  });

  it("keeps a folder that also holds a personal copy, and icons the upstash root", () => {
    const mixed = group("/proj/repo", "/proj/upstash/repo", "/proj/repo");
    const os = group("/proj/upstash/os");
    const root = group("/proj/upstash");
    expect(isUpstashProjectGroup(mixed)).toBe(false);
    expect(isUpstashProjectGroup(os)).toBe(true);
    expect(pickUpstashIconGroup([mixed, os, root])).toBe(root);
    expect(pickUpstashIconGroup([mixed, os])).toBe(os);
    expect(pickUpstashIconGroup([mixed])).toBeNull();
  });
});
