import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { LegendListRef } from "@legendapp/list/react";
import { useGT } from "gt-react";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import { useStableCallback } from "~/hooks/useStableCallback";
import { registerCommands } from "../../shortcuts/dispatcher";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { getTerminalFocusOwner } from "../../lib/terminalFocus";
import { isMacPlatform } from "../../lib/utils";
import { isPreviewFocused } from "../../lib/previewFocus";
import { isInSideChatPane } from "../../lib/sideChatPane";
import { Kbd } from "../ui/kbd";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "./composerFocusRedirect";
import type { MessagesTimelineHistoryControls } from "./MessagesTimeline";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

type Gaps = ReadonlyMap<string | null, readonly string[]>;
type Step = -1 | 1;
type Selection = {
  thread: string;
  id: MessageId | null;
  pending?: { step: Step; rows: readonly MessagesTimelineRow[] };
};

// A gap is drawn immediately before its row. Never skip unseen prompts on the way to a checkpoint.
function neighbor(rows: readonly MessagesTimelineRow[], gaps: Gaps, start: number, step: Step) {
  for (let i = start + step; ; i += step) {
    const seams = gaps.get(rows[step === -1 ? i + 1 : i]?.id ?? null);
    const gap = seams?.at(step === -1 ? -1 : 0);
    if (gap) return { gap };
    const row = rows[i];
    if (!row) return null;
    if (row.kind === "message" && row.message.role === "user" && row.revertTurnCount !== undefined)
      return { id: row.message.id };
  }
}

export function useInlineRewind({
  thread,
  rows,
  listRef,
  navigate,
  gaps,
  history,
  onRewind,
}: {
  thread: string;
  rows: readonly MessagesTimelineRow[];
  listRef: RefObject<LegendListRef | null>;
  navigate: () => void;
  gaps: Gaps;
  history: MessagesTimelineHistoryControls | undefined;
  onRewind: ((turn: number, id: MessageId, restoreFiles: false) => void) | undefined;
}) {
  const view = useOwnerWindow();
  const gt = useGT();
  const [selection, setSelection] = useState<Selection | null>(null);
  const focusBefore = useRef<Element | null>(null);
  const hint = useRef<HTMLDivElement>(null);
  const index =
    selection?.id == null
      ? rows.length
      : rows.findIndex(
          (row) =>
            row.kind === "message" &&
            row.message.id === selection.id &&
            row.revertTurnCount !== undefined,
        );
  const pending = selection?.pending;
  const waiting = pending && history?.loading;
  if (selection && (!onRewind || selection.thread !== thread || index < 0)) {
    setSelection(null);
  } else if (selection && pending && !waiting) {
    const next = neighbor(rows, gaps, index, pending.step);
    if (next?.id) setSelection({ thread, id: next.id });
    else if (history?.error || !history || pending.rows !== rows) {
      setSelection(
        selection.id || history?.hasMoreHistory || gaps.size > 0
          ? { thread, id: selection.id }
          : null,
      );
    }
  }

  const reveal = useStableCallback(() => {
    hint.current?.focus({ preventScroll: true });
    if (index >= rows.length) return;
    navigate();
    void listRef.current?.scrollToIndex({ index, animated: false, viewOffset: 24 });
  });
  const selectedId = selection?.id;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- move the virtual list after the new selection and its keyboard target mount
  useLayoutEffect(() => {
    if (selectedId !== undefined) reveal();
  }, [selectedId, reveal]);

  function move(step: Step) {
    const next = neighbor(rows, gaps, index, step);
    if (next?.id) {
      setSelection({ thread, id: next.id });
    } else if (history && (next?.gap ? history.onLoadGap : step === -1 && history.hasMoreHistory)) {
      setSelection({ thread, id: selection?.id ?? null, pending: { step, rows } });
      if (history.loading) return;
      if (next?.gap) void history.onLoadGap?.(next.gap);
      else history.onLoadEarlier();
    } else if (selection) reveal();
  }

  const onKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (!onRewind || event.isComposing || event.altKey || event.metaKey) return false;
    const toggle = event.ctrlKey && event.shiftKey && event.code === "KeyR";
    if (!toggle && (!selection || event.target !== hint.current || event.ctrlKey || event.shiftKey))
      return false;
    if (
      toggle &&
      (!isMacPlatform(navigator.platform) ||
        getTerminalFocusOwner(view.document) !== null ||
        isPreviewFocused(view.document) ||
        isInSideChatPane(event.target))
    )
      return false;
    if (view.document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR)) return false;
    const key = event.key.toLowerCase();
    if (!toggle && !["k", "j", "arrowup", "arrowdown", "escape", "enter"].includes(key))
      return false;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat && (toggle || key === "enter")) return;
    if (!selection) {
      focusBefore.current = view.document.activeElement;
      move(-1);
      return;
    }
    if (toggle || key === "escape") {
      setSelection(null);
      if (focusBefore.current instanceof HTMLElement)
        focusBefore.current.focus({ preventScroll: true });
      return;
    }
    if (key === "enter") {
      const row = rows[index];
      if (!waiting && row?.kind === "message" && row.revertTurnCount !== undefined) {
        setSelection(null);
        onRewind(row.revertTurnCount, row.message.id, false);
      }
      return;
    }
    move(key === "k" || key === "arrowup" ? -1 : 1);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- register the shortcut in the owning window's capture phase before composer typing
  useEffect(() => registerCommands({}, { view, capture: true, onKeyDown }), [view, onKeyDown]);

  if (!selection || index < 0) return null;
  return {
    id: selection.id,
    hint: (
      <div
        ref={hint}
        tabIndex={-1}
        role="status"
        aria-keyshortcuts="J K ArrowDown ArrowUp Enter Escape"
        onBlur={() => setSelection(null)}
        className="pointer-events-none mx-auto my-1.5 flex max-w-[96%] shrink-0 items-center gap-3 rounded-xl border border-border bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-sm outline-none"
      >
        <span className="flex items-center gap-1">
          <Kbd>K ↑</Kbd>
          <Kbd>J ↓</Kbd>
        </span>
        <span className="flex items-center gap-1.5">
          {waiting ? (
            gt`Loading earlier turns…`
          ) : selection.id ? (
            <>
              <Kbd>↵</Kbd>
              {gt`Revert and keep changes`}
            </>
          ) : (
            gt`Load earlier turns`
          )}
        </span>
        <Kbd>Esc</Kbd>
      </div>
    ),
  };
}
