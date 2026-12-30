import { beforeEach, expect, it, vi } from "vite-plus/test";
import { changeTalkSettings, loadTalkSettings, saveTalkSettings } from "./talkSettings";

const stored = new Map<string, string>();
beforeEach(() => {
  stored.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
});

const settings = { speed: 3, voice: "M2", volume: 100 } as const;

it("remembers a change", () => {
  expect(loadTalkSettings()).toEqual(settings);
  const changed = changeTalkSettings(settings, { speed: 1, voice: "F3", volume: 60 });
  saveTalkSettings(changed);
  expect(loadTalkSettings()).toEqual({ speed: 1, voice: "F3", volume: 60 });
});

it("ignores what it cannot use from storage", () => {
  stored.set("t3code:fork-talk:rate", "fast");
  stored.set("t3code:fork-talk:voice", "Bella");
  stored.set("t3code:fork-talk:volume", "NaN");
  expect(loadTalkSettings()).toEqual(settings);
});

it("changes relative to now, within the limits", () => {
  expect(changeTalkSettings(settings, { speedBy: -0.5, volumeBy: -20 })).toEqual({
    speed: 2.5,
    voice: "M2",
    volume: 80,
  });
  expect(changeTalkSettings(settings, { speedBy: -0.1 }).speed).toBe(2.75);
  expect(changeTalkSettings(settings, { speed: 9, volume: 0 })).toMatchObject({
    speed: 4,
    volume: 10,
  });
  expect(changeTalkSettings(settings, {})).toEqual(settings);
});
