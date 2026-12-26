import type { ForkSlackCard } from "@t3tools/contracts/orchestrationV2";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../../test/render";
import { ForkSlackApproval } from "./ForkSlackCard";

const card: ForkSlackCard = {
  kind: "message",
  target: "#geo",
  inThread: true,
  me: { name: "Yusuf" },
  context: [{ author: "Arda", text: "how do we rank?", ts: "1765000000" }],
  mentionNames: [],
};

function Harness(props: {
  card?: ForkSlackCard;
  responding?: boolean;
  onSubmit?: (draft: string) => void;
  onCancel?: () => void;
  onApprove?: () => void;
}) {
  const [draft, setDraft] = useState("Agent draft");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        props.onSubmit?.(draft);
      }}
    >
      <ForkSlackApproval
        card={props.card ?? card}
        draft={draft}
        initialDraft="Agent draft"
        disabled={props.responding ?? false}
        responding={props.responding ?? false}
        shortcutsEnabled
        onDraftChange={setDraft}
        onApprove={props.onApprove ?? vi.fn()}
        onCancel={props.onCancel ?? vi.fn()}
        onStop={undefined}
      />
    </form>
  );
}

it("ignores keys typed as the card opens, then E edits and Ctrl+Enter sends", async () => {
  using _timers = fakeTimers();
  const onSubmit = vi.fn();
  await using screen = await render(<Harness onSubmit={onSubmit} />);

  await userEvent.keyboard("e{Control>}{Enter}{/Control}");
  expect(document.querySelector("textarea")).toBeNull();
  expect(onSubmit).not.toHaveBeenCalled();
  // Typing keeps the card disarmed, so a pause mid-sentence does not hand it the rest.
  await act(() => vi.advanceTimersByTime(1000));
  await userEvent.keyboard("x");
  await act(() => vi.advanceTimersByTime(1000));
  await userEvent.keyboard("e");
  expect(document.querySelector("textarea")).toBeNull();

  await act(() => vi.advanceTimersByTime(1500));
  await userEvent.keyboard("e");
  const editor = screen.getByRole("textbox", { name: "Slack message" });
  await expect.element(editor).toHaveFocus();
  await userEvent.keyboard("!{Enter}");
  expect(document.querySelector("textarea")).toBeNull();

  await userEvent.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");
  expect(onSubmit).not.toHaveBeenCalled();
  await userEvent.keyboard("{Control>}{Enter}{/Control}");
  expect(onSubmit).toHaveBeenCalledWith("Agent draft!");
  await expect.element(screen.getByRole("button", { name: /Send/ })).toBeDisabled();
  await expect.element(screen.getByText("(edited)")).toBeVisible();
});

it("clicking Send submits the message, then locks", async () => {
  using _timers = fakeTimers();
  const onSubmit = vi.fn();
  await using screen = await render(<Harness onSubmit={onSubmit} />);

  await act(() => vi.advanceTimersByTime(1500));
  await screen.getByRole("button", { name: /Send/ }).click();
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(onSubmit).toHaveBeenCalledWith("Agent draft");
  await expect.element(screen.getByRole("button", { name: /Send/ })).toBeDisabled();
});

it("ignores clicks as the card opens, and locks after Don't send until it is answered", async () => {
  using _timers = fakeTimers();
  const onCancel = vi.fn();
  await using screen = await render(<Harness onCancel={onCancel} />);
  await expect.element(screen.getByRole("button", { name: "Don't send" })).toBeDisabled();

  await act(() => vi.advanceTimersByTime(1500));
  await screen.getByRole("button", { name: "Don't send" }).click();
  expect(onCancel).toHaveBeenCalledTimes(1);
  await expect.element(screen.getByRole("button", { name: "Don't send" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: /Send/ })).toBeDisabled();

  await act(() => vi.advanceTimersByTime(3500));
  await expect.element(screen.getByRole("button", { name: "Don't send" })).toBeEnabled();
});

it("stays locked while a reaction answer is sending and unlocks when it fails", async () => {
  using _timers = fakeTimers();
  const reaction: ForkSlackCard = {
    ...card,
    kind: "reaction_add",
    emoji: "eyes",
    reactTs: "1765000000",
  };
  const onApprove = vi.fn();
  await using screen = await render(<Harness card={reaction} onApprove={onApprove} />);
  await act(() => vi.advanceTimersByTime(1500));

  await screen.getByRole("button", { name: /React/ }).click();
  expect(onApprove).toHaveBeenCalledTimes(1);
  await screen.rerender(<Harness card={reaction} onApprove={onApprove} responding />);
  await expect.element(screen.getByRole("button", { name: "Don't react" })).toBeDisabled();
  await screen.rerender(<Harness card={reaction} onApprove={onApprove} />);
  await expect.element(screen.getByRole("button", { name: "Don't react" })).toBeDisabled();
  await act(() => vi.advanceTimersByTime(2000));
  await expect.element(screen.getByRole("button", { name: "Don't react" })).toBeEnabled();
});
