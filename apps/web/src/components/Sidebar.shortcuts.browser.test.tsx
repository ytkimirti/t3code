import { ProjectId, RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";
import { readTalk } from "../forkTalk/talkSession";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+shift+]", command: "thread.next", when: "!previewFocus && !previewOpen" },
    { key: "mod+1", command: "thread.jump.1", when: "!previewFocus" },
    { key: "ctrl+shift+u", command: "thread.nextUnread", when: "isMac" },
    { key: "mod+shift+u", command: "thread.nextUnread" },
    { key: "ctrl+e", command: "thread.next", when: "!terminalFocus" },
    { key: "ctrl+q", command: "thread.previous", when: "!terminalFocus" },
    { key: "ctrl+shift+space", command: "talk.toggle" },
  ]);
  return { ...actual, primaryServerKeybindingsAtom: Atom.make(keybindings) };
});

it("keeps custom thread shortcuts working after the composer takes focus", async () => {
  const first = threadWithHistory("thread-a", 1);
  const second = threadWithHistory("thread-b", 1);
  const third = threadWithHistory("thread-c", 1);
  const threads = [first, second, { ...third, unread: true as const }];
  using _environment = installFakeEnvironment(threads);
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  await page.viewport(1400, 900);
  const path = (id: string) => `/${ENVIRONMENT_ID}/${id}`;
  await using app = await openApp(path(first.id));
  const composer = page.getByTestId("composer-editor");
  for (const modifier of ["Control", "Meta"]) {
    await userEvent.click(composer);
    await userEvent.keyboard(`{${modifier}>}{Shift>}u{/Shift}{/${modifier}}`);
    await vi.waitFor(() => expect(app.router.history.location.pathname).toBe(path(third.id)));
    await app.router.navigate({ to: path(first.id) });
  }
  await userEvent.click(composer);
  await userEvent.keyboard("{Control>}e{/Control}");
  await vi.waitFor(() => expect(app.router.history.location.pathname).toBe(path(second.id)));
  await userEvent.click(composer);
  await userEvent.keyboard("{Control>}e{/Control}");
  await vi.waitFor(() => expect(app.router.history.location.pathname).toBe(path(third.id)));
  await userEvent.click(composer);
  await userEvent.keyboard("{Control>}q{/Control}");
  await vi.waitFor(() => expect(app.router.history.location.pathname).toBe(path(second.id)));

  const input = document.createElement("input");
  document.body.append(input);
  using _input = { [Symbol.dispose]: () => input.remove() };
  for (const attribute of ["data-keybinding-capture", "data-terminal-owner"]) {
    input.setAttribute(attribute, attribute === "data-terminal-owner" ? "drawer" : "");
    input.focus();
    await userEvent.keyboard("{Control>}e{/Control}");
    expect(app.router.history.location.pathname).toBe(path(second.id));
    input.removeAttribute(attribute);
  }

  // A focused widget that claims a thread jump (the SSH host suggestions) keeps it.
  input.addEventListener("keydown", (event) => event.stopPropagation());
  input.focus();
  await userEvent.keyboard("{Meta>}1{/Meta}");
  expect(app.router.history.location.pathname).toBe(path(second.id));
});

it("hides Talk, shows when it waits, and turns it on and off in place", async () => {
  const project = { id: ProjectId.make("project-talk"), title: "Talk" };
  // An open request also keeps these old threads out of the settled shelf.
  const request = {
    id: RuntimeRequestId.make("ask"),
    kind: "user_input" as const,
    createdAt: DateTime.nowUnsafe(),
  };
  const work = threadWithHistory("work", 1);
  const talk = {
    ...threadWithHistory("spoken", 1),
    projectId: project.id,
    pendingRuntimeRequest: request,
  };
  const job = {
    ...threadWithHistory("job", 1),
    pendingRuntimeRequest: request,
    delegatedFrom: { environmentId: ENVIRONMENT_ID, threadId: talk.id, title: talk.title },
  };
  using _environment = installFakeEnvironment([work, talk, job], { extraProjects: [project] });
  // Talk stays at "starting" until the microphone answers.
  using _microphone = vi
    .spyOn(navigator.mediaDevices, "getUserMedia")
    .mockReturnValue(new Promise(() => {}));
  await page.viewport(1400, 900);
  const path = `/${ENVIRONMENT_ID}/${work.id}`;
  await using app = await openApp(path);

  await expect.element(page.getByText(job.title).first()).toBeVisible();
  expect(page.getByText(talk.title).query()).toBeNull();

  const button = page.getByRole("button", { name: "Talk: Talk needs your answer" });
  await expect.element(button).toHaveAttribute("aria-pressed", "false");
  await button.click();
  await expect.element(button).toHaveAttribute("aria-pressed", "true");
  await button.click();
  await expect.element(button).toHaveAttribute("aria-pressed", "false");

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Control>}{Shift>} {/Shift}{/Control}");
  await vi.waitFor(() => expect(readTalk().status).toBe("starting"));
  await userEvent.keyboard("{Control>}{Shift>} {/Shift}{/Control}");
  await vi.waitFor(() => expect(readTalk().status).toBe("off"));
  // A focused terminal, which keeps the keys it handles, does not take this one.
  const terminal = document.createElement("input");
  document.body.append(terminal);
  using _terminal = { [Symbol.dispose]: () => terminal.remove() };
  terminal.setAttribute("data-terminal-owner", "drawer");
  terminal.addEventListener("keydown", (event) => event.stopPropagation());
  for (const status of ["starting", "off"]) {
    terminal.focus();
    await userEvent.keyboard("{Control>}{Shift>} {/Shift}{/Control}");
    await vi.waitFor(() => expect(readTalk().status).toBe(status));
  }
  expect(app.router.history.location.pathname).toBe(path);

  const waiting = page.getByRole("button", { name: "Talk needs your answer", exact: true });
  await waiting.click();
  await vi.waitFor(() =>
    expect(app.router.history.location.pathname).toBe(`/${ENVIRONMENT_ID}/${talk.id}`),
  );
  await expect.element(waiting).not.toBeInTheDocument();
});
