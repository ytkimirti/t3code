import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { ForkVoiceNote } from "./ForkVoiceNote";
import { pendingDraftWork } from "./pendingDraftWork";

function key(type: "keydown" | "keyup", value = "F18", timeStamp = 0) {
  const event = new KeyboardEvent(type, { key: value, bubbles: true, cancelable: true });
  Object.defineProperty(event, "timeStamp", { value: timeStamp });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

it("attaches microphone samples as a WAV on tap or hold and drops cancelled or switched drafts", async () => {
  await userEvent.keyboard("a");
  const context = new AudioContext();
  const oscillator = context.createOscillator();
  const output = context.createMediaStreamDestination();
  oscillator.connect(output);
  oscillator.start();
  await context.resume();
  await using _audio = {
    async [Symbol.asyncDispose]() {
      oscillator.stop();
      await context.close();
    },
  };
  using mic = vi
    .spyOn(navigator.mediaDevices, "getUserMedia")
    .mockImplementation(async () => output.stream.clone());
  const attach = vi.fn(async (_file: File) => {});
  const background = vi.fn(async (_file: File) => {});
  const view = (draft: string, enabled = true) => (
    <>
      <ForkVoiceNote ownsShortcut={() => false} enabled draftKey="main" onAttach={background} />
      <ForkVoiceNote
        ownsShortcut={() => true}
        enabled={enabled}
        draftKey={draft}
        onAttach={attach}
      />
    </>
  );
  await using screen = await render(view("a"), { router: false }); // Window key handling only, no environment connection.
  const start = async () => {
    key("keydown");
    key("keyup");
    await expect.element(screen.getByRole("status", { name: "Recording" })).toBeVisible();
    await expect.element(screen.getByText(/0:0[1-9] \/ 5:00/)).toBeVisible();
  };
  await start();
  key("keydown", "F19", 100);
  key("keydown");
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "c", metaKey: true }));
  key("keydown", "F19");
  await screen.rerender(view("a", false));
  expect(attach).not.toHaveBeenCalled();
  expect(pendingDraftWork.has("a")).toBe(true);
  key("keydown");
  key("keydown", "F19");
  await vi.waitFor(() => expect(attach).toHaveBeenCalledOnce());
  await screen.rerender(view("a"));
  const file = attach.mock.calls[0]![0];
  expect(file.type).toBe("audio/wav");
  const bytes = await file.arrayBuffer();
  expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("RIFF");
  expect(new DataView(bytes).getUint32(24, true)).toBe(16000);
  expect(new Int16Array(bytes, 44).some((sample) => Math.abs(sample) > 100)).toBe(true);
  await start();
  key("keydown", "F19", 450);
  await vi.waitFor(() => expect(attach).toHaveBeenCalledTimes(2));
  key("keydown");
  expect(key("keydown", "Escape")).toBe(true);
  expect(pendingDraftWork.has("a")).toBe(false);
  key("keydown");
  await screen.rerender(view("b"));
  expect(pendingDraftWork.has("a")).toBe(false);
  expect(attach).toHaveBeenCalledTimes(2);
  expect(mic).toHaveBeenCalled();
  expect(background).not.toHaveBeenCalled();
});
