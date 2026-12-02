import { describe, expect, it } from "vite-plus/test";

import {
  isUpstashProjectGroup,
  isUpstashWorkspaceRoot,
  pickUpstashIconGroup,
  projectsShownByUpstashFilter,
  upstashFilterFromShortcut,
  upstashFilterShowsGroup,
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

  it("scopes to the projects the filter shows, or nothing when it shows them all", () => {
    const projects = [
      project("work", "/proj/upstash"),
      project("os", "/proj/upstash/os"),
      project("home", "/proj"),
    ];
    expect(projectsShownByUpstashFilter("hide", projects)).toEqual([projects[2]]);
    expect(projectsShownByUpstashFilter("only", projects)).toEqual([projects[0], projects[1]]);
    expect(projectsShownByUpstashFilter("all", projects)).toBeNull();
    expect(projectsShownByUpstashFilter("hide", [project("home", "/proj")])).toBeNull();
    expect(projectsShownByUpstashFilter("only", [project("os", "/proj/upstash/os")])).toBeNull();
  });

  it("keeps a folder holding both kinds under either filter, and icons the upstash root", () => {
    const mixed = group("/proj/repo", "/proj/upstash/repo", "/proj/repo");
    const os = group("/proj/upstash/os");
    const root = group("/proj/upstash");
    expect(isUpstashProjectGroup(mixed)).toBe(false);
    expect(isUpstashProjectGroup(os)).toBe(true);
    expect(upstashFilterShowsGroup("hide", mixed)).toBe(true);
    expect(upstashFilterShowsGroup("only", mixed)).toBe(true);
    expect(upstashFilterShowsGroup("hide", os)).toBe(false);
    expect(upstashFilterShowsGroup("only", group("/proj"))).toBe(false);
    expect(pickUpstashIconGroup([mixed, os, root])).toBe(root);
    expect(pickUpstashIconGroup([mixed, os])).toBe(os);
    expect(pickUpstashIconGroup([mixed])).toBeNull();
  });

  it("maps Mod+Alt+U to only and Mod+Alt+Shift+U to hide, per platform", () => {
    const key = (over: Partial<KeyboardEvent>, altGraph = false) => ({
      code: "KeyU",
      altKey: true,
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
      repeat: false,
      getModifierState: (modifier: string) => modifier === "AltGraph" && altGraph,
      ...over,
    });
    expect(upstashFilterFromShortcut(key({ metaKey: true }), true)).toBe("only");
    expect(upstashFilterFromShortcut(key({ metaKey: true, shiftKey: true }), true)).toBe("hide");
    expect(upstashFilterFromShortcut(key({ ctrlKey: true }), false)).toBe("only");
    expect(upstashFilterFromShortcut(key({ ctrlKey: true }), true)).toBeNull();
    expect(upstashFilterFromShortcut(key({ metaKey: true, altKey: false }), true)).toBeNull();
    expect(upstashFilterFromShortcut(key({ metaKey: true, repeat: true }), true)).toBeNull();
    expect(upstashFilterFromShortcut(key({ ctrlKey: true }, true), false)).toBeNull();
  });
});
