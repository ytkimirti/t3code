import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { OwnerWindowContext } from "../../lib/ownerWindow";
import { DraftId } from "../../composerDraftStore";
import { readVoiceSnapShot } from "../../lib/desktopSnapShot";
import { forkVoiceNoteTakes } from "../../speech/forkVoiceKey";
import { forkVoiceStatus } from "../../speech/forkVoiceStatus";
import { toastManager } from "../ui/toast";
import { ForkVoiceNote } from "./ForkVoiceNote";

const speech = { prewarm: vi.fn(), transcribe: vi.fn<() => Promise<string>>() };

function key(value = "F17", init: KeyboardEventInit = {}, type = "keydown") {
  return !window.dispatchEvent(
    new KeyboardEvent(type, { key: value, bubbles: true, cancelable: true, ...init }),
  );
}
const release = () => key("F18", {}, "keyup");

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
  speech.transcribe.mockReset().mockResolvedValue("hello");
  const attach = vi.fn(async (_file: File, _target: unknown) => {});
  const insert = vi.fn((text: string, target: unknown) => `${String(target)}: ${text}`);
  const advance = vi.fn();
  const sent = vi.fn((_draft: string, _prompt: string) => true);
  const background = vi.fn(() => null);
  const view = (draft: string, enabled = true) => (
    <>
      <ForkVoiceNote
        ownsShortcut={() => false}
        enabled
        draftTarget={DraftId.make("main")}
        speech={speech}
        captureSend={background}
        onAdvance={background}
        onInsert={background}
        onOpen={background}
        onAttach={async () => void background()}
      />
      <ForkVoiceNote
        ownsShortcut={() => true}
        enabled={enabled}
        draftTarget={DraftId.make(draft)}
        speech={speech}
        captureSend={() => (prompt) => sent(draft, prompt)}
        onAdvance={advance}
        onInsert={insert}
        onOpen={vi.fn()}
        onAttach={attach}
      />
    </>
  );
  const screen = stack.use(await render(view(initialDraft), { router: false })); // Window key handling only, no environment connection.
  const recorded = () => expect.element(screen.getByText(/0:0[1-9] \/ 5:00/)).toBeVisible();
  const start = async (value: string) => {
    if (value === "F17") key(value);
    key(value);
    await recorded();
  };
  return { mic, attach, insert, advance, sent, background, view, screen, start, recorded };
}

it("inserts the transcript on double tap or hold and drops cancelled or switched drafts", async () => {
  await using stack = new AsyncDisposableStack();
  const { mic, attach, insert, sent, background, view, screen, start } = await setup(stack, "a");
  key("c", { metaKey: true });
  key();
  key("c", { metaKey: true });
  key();
  expect(mic).not.toHaveBeenCalled();
  key();
  await expect.element(screen.getByText(/0:0[1-9] \/ 5:00/)).toBeVisible();
  window.dispatchEvent(new Event("blur"));
  key("c", { metaKey: true });
  expect(insert).not.toHaveBeenCalled();
  key();
  const stream = await mic.mock.results[0]!.value;
  await vi.waitFor(() => expect(insert).toHaveBeenCalledExactlyOnceWith("hello", "a"));
  expect(stream.getTracks()[0]!.readyState).toBe("ended");
  await start("F18");
  release();
  await vi.waitFor(() => expect(insert).toHaveBeenCalledTimes(2));
  await start("F18");
  expect(key("Escape")).toBe(true);
  release();
  await start("F18");
  await screen.rerender(view("b"));
  await expect
    .element(screen.getByRole("button", { name: "Discard recording" }))
    .not.toBeInTheDocument();
  expect(speech.transcribe).toHaveBeenCalledTimes(2);
  expect(sent).not.toHaveBeenCalled();
  expect(attach).not.toHaveBeenCalled();
  expect(background).not.toHaveBeenCalled();
});

it("opens the next thread at once and sends from the old one when its text is ready", async () => {
  await using stack = new AsyncDisposableStack();
  const { advance, insert, sent, view, screen, start } = await setup(stack, "a");
  const first = Promise.withResolvers<string>();
  const second = Promise.withResolvers<string>();
  speech.transcribe.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  expect(key("Enter", { metaKey: true })).toBe(false);
  await start("F18");
  const shot = readVoiceSnapShot("shot")!;
  expect(shot.target).toBe("a");
  expect(key("Enter", { metaKey: true })).toBe(true);
  expect(advance).toHaveBeenCalledTimes(1);
  await expect.element(screen.getByRole("status", { name: "Transcribing…" })).toBeVisible();
  await screen.rerender(view("b"));
  // The Enter that sent the note is still down in the next thread.
  expect(key("Enter", { metaKey: true, repeat: true })).toBe(true);
  release();
  await expect.element(screen.getByRole("status")).not.toBeInTheDocument();
  // The next thread records while the first is still transcribed. Karabiner may omit Command.
  await start("F18");
  expect([forkVoiceStatus("a"), forkVoiceStatus("b")]).toEqual(["transcribing", "dictating"]);
  expect(key("Enter")).toBe(true);
  await screen.rerender(view("c"));
  await vi.waitFor(() => expect(speech.transcribe).toHaveBeenCalledTimes(2));
  expect(sent).not.toHaveBeenCalled();
  first.resolve("one");
  // A screenshot still being saved belongs to the message.
  await vi.waitFor(() => expect(speech.transcribe.mock.settledResults[0]?.type).toBe("fulfilled"));
  expect(insert).not.toHaveBeenCalled();
  shot.settled();
  await vi.waitFor(() => expect(sent).toHaveBeenCalledExactlyOnceWith("a", "a: one"));
  second.resolve("two");
  await vi.waitFor(() => expect(sent).toHaveBeenLastCalledWith("b", "b: two"));
  expect(sent).toHaveBeenCalledTimes(2);
  expect(advance).toHaveBeenCalledTimes(2);
});

it("sends when Enter follows a release before the text is ready", async () => {
  await using stack = new AsyncDisposableStack();
  const { advance, sent, start } = await setup(stack, "a");
  for (const metaKey of [false, true]) {
    const text = Promise.withResolvers<string>();
    speech.transcribe.mockReturnValueOnce(text.promise);
    await start("F18");
    release();
    expect(key("Enter", { shiftKey: true })).toBe(false);
    expect(key("Enter", { metaKey })).toBe(true);
    expect(key("Enter", { metaKey })).toBe(true);
    expect(advance).toHaveBeenCalledTimes(metaKey ? 1 : 0);
    text.resolve("late");
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(metaKey ? 2 : 1));
    expect(key("Enter", { metaKey })).toBe(false);
  }
});

it("keeps the audio and sends nothing when transcription fails or hears nothing", async () => {
  await using stack = new AsyncDisposableStack();
  const { attach, insert, sent, view, screen, start } = await setup(stack, "a");
  speech.transcribe.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce("");
  await start("F18");
  key("Enter", { metaKey: true });
  await screen.rerender(view("b"));
  await vi.waitFor(() => expect(attach).toHaveBeenCalledOnce());
  const [file, target] = attach.mock.calls[0]!;
  expect(target).toBe("a");
  expect(file.name).toMatch(/^recording-\d{13}\.wav$/);
  const bytes = await file.arrayBuffer();
  expect(new DataView(bytes).getUint32(24, true)).toBe(16000);
  expect(new Int16Array(bytes, 44).some((sample) => Math.abs(sample) > 100)).toBe(true);
  await start("F18");
  key("Enter", { metaKey: true });
  await vi.waitFor(() => expect(speech.transcribe).toHaveBeenCalledTimes(2));
  await expect.element(screen.getByRole("status")).not.toBeInTheDocument();
  expect(attach).toHaveBeenCalledOnce();
  expect(insert).not.toHaveBeenCalled();
  expect(sent).not.toHaveBeenCalled();
});

it("stays quiet about a silent recording unless it was meant to be sent", async () => {
  await using stack = new AsyncDisposableStack();
  const { insert, sent, screen, start } = await setup(stack, "a");
  const toast = stack.use(vi.spyOn(toastManager, "add").mockReturnValue("toast"));
  speech.transcribe.mockResolvedValue("");
  await start("F18");
  release();
  await vi.waitFor(() => expect(speech.transcribe).toHaveBeenCalledTimes(1));
  await expect.element(screen.getByRole("status")).not.toBeInTheDocument();
  expect(toast).not.toHaveBeenCalled();
  await start("F18");
  key("Enter", { metaKey: true });
  await vi.waitFor(() => expect(toast).toHaveBeenCalledOnce());
  expect(insert).not.toHaveBeenCalled();
  expect(sent).not.toHaveBeenCalled();
});

it("types into another focused field and leaves questions to upstream dictation", async () => {
  await using stack = new AsyncDisposableStack();
  const { advance, insert, sent, view, screen, start } = await setup(stack, "a");
  await screen.rerender(view("a", false));
  expect(forkVoiceNoteTakes(window)).toBe(false);
  expect(key("F18")).toBe(false);
  const field = document.createElement("textarea");
  document.body.append(field);
  try {
    field.value = "find ";
    field.focus();
    expect(forkVoiceNoteTakes(window)).toBe(true);
    await start("F18");
    expect(key("Enter", { metaKey: true })).toBe(true);
    field.blur();
    await vi.waitFor(() => expect(field.value).toBe("find hello"));
  } finally {
    field.remove();
  }
  expect(advance).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
  expect(sent).not.toHaveBeenCalled();
});

it("routes background and pop-out recordings to their original draft", async () => {
  await using stack = new AsyncDisposableStack();
  const { insert, background, view, screen, recorded } = await setup(stack, "b");
  const send = (detail: string) => window.dispatchEvent(new CustomEvent("fork:voice", { detail }));
  send("hold");
  await recorded();
  send("cancel");
  await expect.element(screen.getByRole("status")).not.toBeInTheDocument();
  send("tap");
  send("tap");
  await recorded();
  send("tap");
  await vi.waitFor(() => expect(insert).toHaveBeenCalledTimes(1));
  // A locked note in another window must still receive a global stop via the main window.
  const frame = document.createElement("iframe");
  document.body.append(frame);
  try {
    const popout = frame.contentWindow!;
    await screen.rerender(<OwnerWindowContext value={popout}>{view("popout")}</OwnerWindowContext>);
    for (const stop of [() => send("tap"), () => expect(key()).toBe(true)]) {
      popout.dispatchEvent(new KeyboardEvent("keydown", { key: "F17" }));
      popout.dispatchEvent(new KeyboardEvent("keydown", { key: "F17" }));
      await recorded();
      stop();
      await vi.waitFor(() => expect(insert).toHaveBeenLastCalledWith("hello", "popout"));
      await expect.element(screen.getByRole("status")).not.toBeInTheDocument();
      insert.mockClear();
    }
  } finally {
    frame.remove();
  }
  await screen.rerender(view("b"));
  send("hold");
  await recorded();
  send("interrupt");
  const region = readVoiceSnapShot("region")!;
  send("interrupt");
  send("release");
  await screen.rerender(view("elsewhere"));
  expect(insert).not.toHaveBeenCalled();
  region.settled();
  await vi.waitFor(() => expect(insert).toHaveBeenCalledExactlyOnceWith("hello", "b"));
  expect(background).not.toHaveBeenCalled();
});
