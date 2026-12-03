import { describe, expect, it } from "vite-plus/test";

import {
  pickAreaIconGroup,
  projectAreaOfRoot,
  projectFilterFromShortcut,
  projectFilterShowsGroup,
  projectsShownByFilter,
} from "./forkProjectFilter";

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

describe("forkProjectFilter", () => {
  it("files a project under a whole upstash or cascode folder segment", () => {
    expect(projectAreaOfRoot("/home/yusuf/proj/upstash")).toBe("upstash");
    expect(projectAreaOfRoot("/home/yusuf/proj/upstash/os")).toBe("upstash");
    expect(projectAreaOfRoot("C:\\work\\Upstash\\docs")).toBe("upstash");
    expect(projectAreaOfRoot("/home/yusuf/proj/cascode/cascode-web")).toBe("cascode");
    expect(projectAreaOfRoot("/home/yusuf/proj/cascode-notes")).toBeNull();
    expect(projectAreaOfRoot("/home/yusuf/proj/upstash-notes")).toBeNull();
    expect(projectAreaOfRoot("/home/yusuf/proj")).toBeNull();
  });

  it("scopes to the projects each filter shows, or nothing when it shows them all", () => {
    const projects = [
      project("work", "/proj/upstash"),
      project("os", "/proj/upstash/os"),
      project("lab", "/proj/cascode/cascode"),
      project("home", "/proj"),
    ];
    expect(projectsShownByFilter("upstash", projects)).toEqual([projects[0], projects[1]]);
    expect(projectsShownByFilter("cascode", projects)).toEqual([projects[2]]);
    expect(projectsShownByFilter("other", projects)).toEqual([projects[3]]);
    expect(projectsShownByFilter("all", projects)).toBeNull();
    expect(projectsShownByFilter("other", [project("home", "/proj")])).toBeNull();
    expect(projectsShownByFilter("cascode", [project("home", "/proj")])).toEqual([]);
  });

  it("keeps a folder while it holds any shown project, and icons the area root", () => {
    const mixed = group("/proj/repo", "/proj/upstash/repo", "/proj/repo");
    const os = group("/proj/upstash/os");
    const root = group("/proj/upstash");
    expect(projectFilterShowsGroup("other", mixed)).toBe(true);
    expect(projectFilterShowsGroup("upstash", mixed)).toBe(true);
    expect(projectFilterShowsGroup("cascode", mixed)).toBe(false);
    expect(projectFilterShowsGroup("other", os)).toBe(false);
    expect(pickAreaIconGroup([mixed, os, root], "upstash")).toBe(root);
    expect(pickAreaIconGroup([mixed, os], "upstash")).toBe(os);
    expect(pickAreaIconGroup([mixed], "upstash")).toBeNull();
    expect(pickAreaIconGroup([group("/proj/cascode/cascode")], "cascode")).not.toBeNull();
  });

  it("maps Ctrl+Shift (macOS) or Alt+Shift (elsewhere) + 1, 2, 3, 0 to the areas", () => {
    const key = (over: Partial<KeyboardEvent>, altGraph = false) => ({
      code: "Digit1",
      altKey: false,
      shiftKey: true,
      metaKey: false,
      ctrlKey: true,
      repeat: false,
      getModifierState: (modifier: string) => modifier === "AltGraph" && altGraph,
      ...over,
    });
    const other = { ctrlKey: false, altKey: true };
    expect(projectFilterFromShortcut(key({}), true)).toBe("upstash");
    expect(projectFilterFromShortcut(key({ code: "Digit2" }), true)).toBe("cascode");
    expect(projectFilterFromShortcut(key({ code: "Digit3" }), true)).toBe("other");
    expect(projectFilterFromShortcut(key({ code: "Digit0" }), true)).toBe("all");
    expect(projectFilterFromShortcut(key({ ...other, code: "Digit2" }), false)).toBe("cascode");
    expect(projectFilterFromShortcut(key({}), false)).toBeNull();
    expect(projectFilterFromShortcut(key(other), true)).toBeNull();
    expect(projectFilterFromShortcut(key({ code: "Digit4" }), true)).toBeNull();
    expect(projectFilterFromShortcut(key({ shiftKey: false }), true)).toBeNull();
    expect(projectFilterFromShortcut(key({ metaKey: true }), true)).toBeNull();
    expect(projectFilterFromShortcut(key({ repeat: true }), true)).toBeNull();
    expect(projectFilterFromShortcut(key(other, true), false)).toBeNull();
  });
});
