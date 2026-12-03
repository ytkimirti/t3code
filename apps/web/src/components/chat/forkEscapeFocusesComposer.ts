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
  // Escape first dismisses a selection's toolbar; focusing the composer would drop the selection.
  if (document.getSelection()?.isCollapsed === false) return false;
  return true;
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
