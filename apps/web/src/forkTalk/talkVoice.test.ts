import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { Speaker } from "./speaker";
import { readyVoice, RECORDED } from "./talkVoice";

const played: string[] = [];
const onDownloading = vi.fn();
const onError = vi.fn();
let speaker: Speaker;
let closed: AbortController;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  played.length = 0;
  closed = new AbortController();
  speaker = new Speaker(
    {
      player: {
        play: async (url) => void played.push(url),
        pause: () => {},
        resume: () => {},
        stop: () => {},
        setRate: () => {},
      },
      synthesize: async (text) => text,
      release: () => {},
      onChange: () => {},
      onError: () => {},
    },
    3,
  );
});
afterEach(() => vi.useRealTimers());

const ready = (prepare: (onDownload: () => void) => Promise<void>) =>
  readyVoice(speaker, { prepare, onDownloading, onError }, closed.signal);

it("says nothing when the voice is installed", async () => {
  await ready(async () => {});
  await vi.advanceTimersByTimeAsync(0);
  expect(played).toEqual([]);
  expect(speaker.off).toBe(false);
});

it("says once that it is downloading, keeps replies quiet, and says when it is ready", async () => {
  const download = Promise.withResolvers<void>();
  const done = ready((onDownload) => {
    onDownload();
    return download.promise;
  });
  speaker.say("First answer.");
  speaker.say("Second answer.");
  await vi.advanceTimersByTimeAsync(0);
  expect(played).toEqual([RECORDED.downloading.url]);
  expect(onDownloading).toHaveBeenLastCalledWith(true);
  download.resolve();
  await done;
  await vi.advanceTimersByTimeAsync(0);
  expect(played.slice(1).join(" ")).toBe("The voice is ready. Say repeat to hear the last answer.");
  expect(onDownloading).toHaveBeenLastCalledWith(false);
  speaker.repeat();
  await vi.advanceTimersByTimeAsync(0);
  expect(played.at(-1)).toBe("Second answer.");
});

it("tries a failed download again and reports the failure once", async () => {
  const prepare = vi.fn(async (onDownload: () => void) => {
    onDownload();
    if (prepare.mock.calls.length < 3) throw new Error("offline");
  });
  const done = ready(prepare);
  await vi.advanceTimersByTimeAsync(60_000);
  await done;
  await vi.advanceTimersByTimeAsync(0);
  expect(prepare).toHaveBeenCalledTimes(3);
  expect(onError).toHaveBeenCalledTimes(2);
  expect(played).toEqual([RECORDED.downloading.url, RECORDED.failed.url, "The voice is ready."]);
});

it("stops trying when the conversation ends", async () => {
  const prepare = vi.fn(async () => {
    throw new Error("offline");
  });
  const done = ready(prepare);
  await vi.advanceTimersByTimeAsync(0);
  closed.abort();
  await vi.advanceTimersByTimeAsync(60_000);
  await done;
  expect(prepare).toHaveBeenCalledOnce();
});
