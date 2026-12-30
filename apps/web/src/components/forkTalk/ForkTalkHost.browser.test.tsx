import { expect, it, vi } from "vite-plus/test";

import { readTalk, type TalkView } from "../../forkTalk/talkSession";
import { render } from "../../../test/render";
import { ForkTalkHost, ForkTalkPill } from "./ForkTalkHost";
import { isTalkToggle } from "./talkControls";

const pill = (view: Partial<TalkView>) => {
  const actions = { onOpen: vi.fn(), onSleep: vi.fn(), onEnd: vi.fn() };
  return { actions, element: <ForkTalkPill talk={{ ...readTalk(), ...view }} {...actions} /> };
};

it("shows nothing while Talk is off", async () => {
  await using screen = await render(<ForkTalkHost />, { router: "/" });
  expect(screen.container.textContent).toBe("");
});

it("says what it is doing and has a button for each hands-on action", async () => {
  const { actions, element } = pill({ status: "hearing" });
  await using screen = await render(element);
  await expect.element(screen.getByRole("status")).toHaveTextContent("Hearing you");
  await screen.getByRole("button", { name: "Hearing you" }).click();
  await screen.getByRole("button", { name: "Stop listening for now" }).click();
  await screen.getByRole("button", { name: "End conversation" }).click();
  for (const action of Object.values(actions)) expect(action).toHaveBeenCalledOnce();
});

it("tells how to wake it", async () => {
  const { element } = pill({ status: "asleep" });
  await using screen = await render(element);
  await expect.element(screen.getByRole("status")).toHaveTextContent("Asleep, say “wake up”");
  await expect.element(screen.getByRole("button", { name: "Wake up", exact: true })).toBeVisible();
});

it("toggles on Ctrl+Shift+Space only", () => {
  const key = { code: "Space", ctrlKey: true, shiftKey: true, altKey: false, metaKey: false };
  expect(isTalkToggle(key)).toBe(true);
  expect(isTalkToggle({ ...key, metaKey: true })).toBe(false);
  expect(isTalkToggle({ ...key, shiftKey: false })).toBe(false);
});
