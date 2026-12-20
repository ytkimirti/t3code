import { voiceMessageDuration } from "@t3tools/shared/speech";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { EnvironmentId } from "@t3tools/contracts";
import { fakeTimers, render, stubGlobal } from "../../../test/render";
import { OwnerWindowContext } from "../../lib/ownerWindow";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { readVoiceSnapShot } from "../../lib/desktopSnapShot";
import { ForkVoiceNote } from "./ForkVoiceNote";
import { pendingDraftWork } from "./pendingDraftWork";

function key(value = "F17", metaKey = false) {
  const event = new KeyboardEvent("keydown", {
    key: value,
    metaKey,
    bubbles: true,
    cancelable: true,
  });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

async function setup(stack: AsyncDisposableStack, initialDraft: string) {
  await userEvent.keyboard("a");
  const context = new AudioContext();
  const oscillator = context.createOscillator();
  const output = context.createMediaStreamDestination();
  oscillator.connect(output);
  oscillator.start();
  await context.resume();
  stack.use({
    async [Symbol.asyncDispose]() {
      oscillator.stop();
      await context.close();
    },
  });
  const mic = stack.use(
    vi
      .spyOn(navigator.mediaDevices, "getUserMedia")
      .mockImplementation(async () => output.stream.clone()),
  );
  const attach = vi.fn(async (_file: File, _target: unknown) => {});
  const sendNext = vi.fn();
  const background = vi.fn(async (_file: File) => {});
  const view = (draft: string, enabled = true) => (
    <>
      <ForkVoiceNote
        ownsShortcut={() => false}
        enabled
        draftTarget={DraftId.make("main")}
        onSendNext={sendNext}
        onAttach={background}
      />
      <ForkVoiceNote
        ownsShortcut={() => true}
        enabled={enabled}
        draftTarget={DraftId.make(draft)}
        onSendNext={sendNext}
        onAttach={attach}
      />
    </>
  );
  const screen = stack.use(await render(view(initialDraft), { router: false })); // Window key handling only, no environment connection.
  const start = async (value: string) => {
    key(value);
    await expect.element(screen.getByRole("status", { name: "Recording" })).toBeVisible();
    await expect.element(screen.getByText(/0:0[1-9] \/ 5:00/)).toBeVisible();
  };
  return { context, mic, attach, sendNext, background, view, screen, start };
}

it("attaches microphone samples as a WAV on double tap or hold and drops cancelled or switched drafts", async () => {
  await using stack = new AsyncDisposableStack();
  const { context, mic, attach, background, view, screen, start } = await setup(stack, "a");
  key("c", true);
  expect(mic).not.toHaveBeenCalled();
  key();
  expect(mic).not.toHaveBeenCalled();
  key("c", true);
  key();
  expect(mic).not.toHaveBeenCalled();
  await start("F17");
  expect(key("Enter")).toBe(false);
  window.dispatchEvent(new Event("blur"));
  const shot = readVoiceSnapShot("shot")!;
  expect(shot.target).toBe("a");
  const store = useComposerDraftStore.getState();
  key("c", true);
  await screen.rerender(view("a", false));
  expect(attach).not.toHaveBeenCalled();
  expect(pendingDraftWork.has("a")).toBe(true);
  key();
  expect(readVoiceSnapShot("late")).toBeUndefined();
  const stream = await mic.mock.results[0]!.value;
  await vi.waitFor(() => expect(stream.getTracks()[0]!.readyState).toBe("ended"));
  expect(attach).not.toHaveBeenCalled();
  await expect
    .element(screen.getByRole("button", { name: "Stop voice input" }))
    .not.toBeInTheDocument();
  await screen.rerender(view("other"));
  expect(pendingDraftWork.has("a")).toBe(true);
  store.addImages(shot.target, [
    {
      type: "image",
      id: "shot",
      name: "window.png",
      mimeType: "image/png",
      sizeBytes: 1,
      previewUrl: "blob:shot",
      file: new File(["a"], "window.png"),
    },
  ]);
  expect(store.getComposerDraft(shot.target)?.images[0]?.name).toBe("window.png");
  {
    using _desktop = stubGlobal("desktopBridge", {});
    using _timers = fakeTimers();
    const activity = vi.fn();
    window.addEventListener("fork:activity", activity);
    try {
      attach.mockImplementationOnce(async (file) => {
        store.addFiles(shot.target, [
          {
            id: "voice",
            type: "file",
            file,
            name: file.name,
            sizeBytes: file.size,
            mimeType: file.type,
          },
        ]);
      });
      shot.settled();
      await vi.waitFor(() => expect(pendingDraftWork.has("a")).toBe(false));
      expect(attach).toHaveBeenCalledOnce();
      // Recording is over and another draft is open, but the only copy is still in memory.
      activity.mockClear();
      vi.advanceTimersByTime(150_000);
      expect(activity).toHaveBeenCalledTimes(10);
      store.setFileUpload(shot.target, "voice", EnvironmentId.make("local"), "pending-voice");
      activity.mockClear();
      vi.advanceTimersByTime(150_000);
      expect(activity).not.toHaveBeenCalled();
    } finally {
      store.removeFile(shot.target, "voice");
      window.removeEventListener("fork:activity", activity);
    }
  }
  await screen.rerender(view("a"));
  expect(attach.mock.calls[0]![1]).toBe("a");
  const file = attach.mock.calls[0]![0];
  expect(file.type).toBe("audio/wav");
  expect(file.name).toMatch(/^Voice-\d+s-1c-\d\d-\d\d-\d\d\.\d{3}\.wav$/);
  const image = store.getComposerDraft(shot.target)!.images[0]!;
  expect(image.name).toMatch(/^Screenshot \d+\.\ds into Voice-/);
  expect(image.name).toContain(file.name.slice(-16, -4));
  expect(image.file.name).toBe(image.name);
  const bytes = await file.arrayBuffer();
  const wav = new DataView(bytes);
  const cue = 44 + wav.getUint32(40, true);
  expect(new TextDecoder().decode(bytes.slice(cue, cue + 4))).toBe("cue ");
  expect(wav.getUint32(cue + 8, true)).toBe(1);
  expect(wav.getUint32(cue + 32, true)).toBe(
    Math.round(parseFloat(image.name.split(" ")[1]!) * 16_000),
  );
  const decoded = await context.decodeAudioData(bytes.slice(0));
  expect(decoded.duration).toBeCloseTo((cue - 44) / 32_000, 3);
  expect(wav.getUint32(4, true)).toBe(file.size - 8);
  expect(voiceMessageDuration({ name: file.name, sizeBytes: file.size })).toBe((cue - 44) / 32_000);

  expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("RIFF");
  expect(new DataView(bytes).getUint32(24, true)).toBe(16000);
  expect(new Int16Array(bytes, 44).some((sample) => Math.abs(sample) > 100)).toBe(true);
  await start("F18");
  window.dispatchEvent(new KeyboardEvent("keyup", { key: "F18" }));
  await vi.waitFor(() => expect(attach).toHaveBeenCalledTimes(2));
  const plain = attach.mock.calls[1]![0];
  expect(plain.name).toMatch(/^recording-\d{13}\.wav$/);
  expect(voiceMessageDuration({ name: plain.name, sizeBytes: plain.size })).toBe(
    (plain.size - 44) / 32_000,
  );
  key();
  key();
  await expect.element(screen.getByText(/0:0[1-9] \/ 5:00/)).toBeVisible();
  const cancelled = readVoiceSnapShot("cancelled")!;
  store.addImages(cancelled.target, [
    { ...image, name: "other.png", file: new File(["a"], "other.png"), id: "cancelled" },
  ]);
  cancelled.settled();
  expect(key("Escape")).toBe(true);
  expect(store.getComposerDraft(cancelled.target)?.images.map((shot) => shot.name)).toEqual([
    image.name,
    "other.png",
  ]);
  store.removeImage(shot.target, "shot");
  store.removeImage(cancelled.target, "cancelled");
  expect(pendingDraftWork.has("a")).toBe(false);
  key();
  key();
  expect(pendingDraftWork.has("a")).toBe(true);
  await screen.rerender(view("b"));
  expect(pendingDraftWork.has("a")).toBe(false);
  expect(attach).toHaveBeenCalledTimes(2);
  expect(background).not.toHaveBeenCalled();
});

it("routes background and pop-out recordings to their original draft", async () => {
  await using stack = new AsyncDisposableStack();
  const { attach, background, view, screen } = await setup(stack, "b");
  const store = useComposerDraftStore.getState();
  const send = (detail: string) => window.dispatchEvent(new CustomEvent("fork:voice", { detail }));
  send("hold");
  expect(key("Enter")).toBe(false);
  expect(pendingDraftWork.has("b")).toBe(true);
  send("cancel");
  expect(pendingDraftWork.has("b")).toBe(false);
  send("tap");
  send("tap");
  await expect.element(screen.getByText(/0:0[1-9] \/ 5:00/)).toBeVisible();
  send("tap");
  await vi.waitFor(() => expect(attach).toHaveBeenCalledTimes(1));
  // A locked note in another window must still receive a global stop via the main window.
  const frame = document.createElement("iframe");
  document.body.append(frame);
  try {
    const popout = frame.contentWindow!;
    await screen.rerender(<OwnerWindowContext value={popout}>{view("popout")}</OwnerWindowContext>);
    popout.dispatchEvent(new KeyboardEvent("keydown", { key: "F17" }));
    popout.dispatchEvent(new KeyboardEvent("keydown", { key: "F17" }));
    expect(pendingDraftWork.has("popout")).toBe(true);
    await expect.element(screen.getByText(/0:0[1-9] \/ 5:00/)).toBeVisible();
    send("tap");
    await vi.waitFor(() => expect(attach).toHaveBeenCalledTimes(2));
    // When the main window shows the pop-out placeholder it has no composer of its own.
    popout.dispatchEvent(new KeyboardEvent("keydown", { key: "F17" }));
    popout.dispatchEvent(new KeyboardEvent("keydown", { key: "F17" }));
    await expect.element(screen.getByText(/0:0[1-9] \/ 5:00/)).toBeVisible();
    expect(key()).toBe(true);
    await vi.waitFor(() => expect(attach).toHaveBeenCalledTimes(3));
  } finally {
    frame.remove();
  }
  await screen.rerender(view("b"));
  send("hold");
  await expect.element(screen.getByText(/0:0[1-9] \/ 5:00/)).toBeVisible();
  send("interrupt");
  const region = readVoiceSnapShot("region")!;
  send("interrupt");
  send("release");
  key("c", true);
  await screen.rerender(view("elsewhere"));
  store.addImages(region.target, [
    {
      type: "image",
      id: "region",
      name: "region.png",
      mimeType: "image/png",
      sizeBytes: 1,
      previewUrl: "blob:region",
      file: new File(["a"], "region.png"),
    },
  ]);
  region.settled();
  await vi.waitFor(() => expect(attach).toHaveBeenCalledTimes(4));
  expect(attach.mock.calls[3]![1]).toBe("b");
  expect(store.getComposerDraft(region.target)?.images[0]?.name).toContain(
    attach.mock.calls[3]![0].name.slice(-16, -4),
  );
  store.removeImage(region.target, "region");
  expect(background).not.toHaveBeenCalled();
});

it("sends a finished voice note only while its composer is still active", async () => {
  await using stack = new AsyncDisposableStack();
  const { attach, background, mic, sendNext, view, screen, start } = await setup(
    stack,
    "elsewhere",
  );
  const chord = (key: string, repeat = false, metaKey = true) =>
    !window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        code: key === "Enter" ? "Enter" : "Slash",
        repeat,
        metaKey,
        cancelable: true,
      }),
    );
  expect(chord("/")).toBe(false);
  expect(chord("Enter")).toBe(false);
  expect(sendNext).not.toHaveBeenCalled();
  for (const [index, typed] of ["/", ".", "Enter"].entries()) {
    await start("F18");
    const pending = readVoiceSnapShot("shot")!;
    const meta = typed !== ".";
    expect(chord(typed, false, meta)).toBe(true);
    expect(chord(typed, true, meta)).toBe(true);
    expect(sendNext).toHaveBeenCalledTimes(index);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "F18" }));
    expect(key("Enter")).toBe(false);
    expect(pendingDraftWork.has("elsewhere")).toBe(true);
    pending.settled();
    await vi.waitFor(() => expect(sendNext).toHaveBeenCalledTimes(index + 1));
    expect(sendNext).toHaveBeenLastCalledWith(attach.mock.calls.at(-1)![0], "elsewhere");
    expect(pendingDraftWork.has("elsewhere")).toBe(false);
  }
  await start("F18");
  const waiting = readVoiceSnapShot("waiting")!;
  chord("Enter");
  await screen.rerender(view("changed"));
  waiting.settled();
  await vi.waitFor(() => expect(attach).toHaveBeenCalledTimes(4));
  expect(sendNext).toHaveBeenCalledTimes(3);
  expect(mic).toHaveBeenCalled();
  expect(background).not.toHaveBeenCalled();
});
