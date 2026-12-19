import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import "~/components/ChatView";
import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

it("keeps the reading position when sending from history", async () => {
  await page.viewport(1280, 780);
  const thread = threadWithHistory("read-before-send", 24);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await expect.element(page.getByText(`Answer 23 for ${thread.id}.`).first()).toBeVisible();
  const list = page
    .getByText(`Answer 23 for ${thread.id}.`)
    .first()
    .element()
    .closest<HTMLElement>(".messages-timeline-scroll")!;
  list.style.height = "480px";
  list.style.maxHeight = "480px";
  await vi.waitFor(() => expect(list.scrollHeight - list.clientHeight).toBeGreaterThan(1200), {
    timeout: 5000,
  });
  list.dispatchEvent(new WheelEvent("wheel", { deltaY: -1200, bubbles: true }));
  list.scrollTop = list.scrollHeight - list.clientHeight - 1200;
  await vi.waitFor(() => expect(document.querySelector("[data-scroll-to-end]")).not.toBeNull());
  await cdp().send("Input.insertText", { text: "A thought about this paragraph" });
  const before = list.scrollTop;
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands().some((c) => c.type === "message.dispatch")).toBe(true),
  );
  await expect.element(editor).toHaveTextContent("");
  expect(Math.abs(list.scrollTop - before)).toBeLessThan(3);
  expect(document.querySelector("[data-scroll-to-end]")).not.toBeNull();
});
