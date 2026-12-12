import { useEffect } from "react";

import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { isEditableFocused } from "../../lib/editableFocus";
import { eventDocument, useOwnerWindow } from "../../lib/ownerWindow";
import { isPreviewFocused } from "../../lib/previewFocus";
import { isInSideChatPane } from "../../lib/sideChatPane";
import { getTerminalFocusOwner } from "../../lib/terminalFocus";
import { isModelPickerOpen } from "../../modelPickerVisibility";
import { registerCommands } from "../../shortcuts/dispatcher";
import {
  eventPathContainsSelector,
  TYPE_TO_FOCUS_EDITABLE_SELECTOR,
  TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR,
} from "./composerFocusRedirect";

/**
 * Fork: Escape that nothing else claimed returns focus to the composer, so a keyboard-only
 * user is never stranded on a sidebar row or a timeline button. Type-to-focus skips those
 * on purpose (their keys belong to them), which left no way back without the mouse.
 */
export function shouldEscapeFocusComposer(event: KeyboardEvent, consumed: boolean): boolean {
  if (consumed || event.key !== "Escape" || event.repeat || event.isComposing) return false;
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
  const doc = eventDocument(event);
  if (isCommandPaletteOpen(doc.defaultView ?? window) || isModelPickerOpen(doc)) return false;
  if (getTerminalFocusOwner(doc) !== null || isPreviewFocused(doc)) return false;
  if (isInSideChatPane(event.target)) return false;
  if (eventPathContainsSelector(event, TYPE_TO_FOCUS_EDITABLE_SELECTOR)) return false;
  if (doc.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR)) return false;
  if (doc.querySelector('[data-chat-column-maximized-away="true"]')) return false;
  if (hasReadingSelection(doc)) return false;
  return true;
}

/**
 * Fork: upstream binds Escape to thread.stop outside text fields too. There it returns focus to
 * the composer instead, so only Escape in the (empty) composer stops the agent.
 */
export function escapeMayStopAgent(event: KeyboardEvent): boolean {
  const plainEscape =
    event.key === "Escape" && !(event.metaKey || event.ctrlKey || event.altKey || event.shiftKey);
  return !plainEscape || isEditableFocused(event.target);
}

// Focusing the composer would drop text selected outside a text field (for a copy or a cite).
function hasReadingSelection(doc: Document): boolean {
  const selection = doc.getSelection();
  if (!selection || selection.isCollapsed) return false;
  const anchor = selection.anchorNode;
  const element =
    anchor?.nodeType === Node.ELEMENT_NODE ? (anchor as Element) : (anchor?.parentElement ?? null);
  return element?.closest(TYPE_TO_FOCUS_EDITABLE_SELECTOR) == null;
}

export function useForkEscapeFocusesComposer(enabled: boolean, focusComposer: () => void) {
  const view = useOwnerWindow();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers a keydown observer with the window shortcut dispatcher
  useEffect(() => {
    if (!enabled) return;
    return registerCommands(
      {},
      {
        view,
        observe: (event, consumed) => {
          if (!shouldEscapeFocusComposer(event, consumed)) return;
          event.preventDefault();
          focusComposer();
        },
      },
    );
  }, [enabled, focusComposer, view]);
}
