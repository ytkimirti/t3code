import { useEffect } from "react";

import { isCommandPaletteOpen } from "../../commandPaletteBus";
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
  if (isCommandPaletteOpen() || isModelPickerOpen()) return false;
  if (getTerminalFocusOwner() !== null || isPreviewFocused()) return false;
  if (isInSideChatPane(event.target)) return false;
  if (eventPathContainsSelector(event, TYPE_TO_FOCUS_EDITABLE_SELECTOR)) return false;
  if (document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR)) return false;
  if (document.querySelector('[data-chat-column-maximized-away="true"]')) return false;
  if (hasReadingSelection()) return false;
  return true;
}

// Focusing the composer would drop text selected outside a text field (for a copy or a cite).
function hasReadingSelection(): boolean {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed) return false;
  const anchor = selection.anchorNode;
  const element = anchor instanceof Element ? anchor : (anchor?.parentElement ?? null);
  return element?.closest(TYPE_TO_FOCUS_EDITABLE_SELECTOR) == null;
}

export function useForkEscapeFocusesComposer(enabled: boolean, focusComposer: () => void) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers a keydown observer with the window shortcut dispatcher
  useEffect(() => {
    if (!enabled) return;
    return registerCommands(
      {},
      {
        observe: (event, consumed) => {
          if (!shouldEscapeFocusComposer(event, consumed)) return;
          event.preventDefault();
          focusComposer();
        },
      },
    );
  }, [enabled, focusComposer]);
}
