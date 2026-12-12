import { useEffect, useState } from "react";
import { useGT } from "gt-react";
import type { MessageId } from "@t3tools/contracts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { registerCommands } from "../../shortcuts/dispatcher";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { getTerminalFocusOwner } from "../../lib/terminalFocus";
import { isMacPlatform } from "../../lib/utils";
import { isPreviewFocused } from "../../lib/previewFocus";
import { isInSideChatPane } from "../../lib/sideChatPane";
import { CommandPaletteContent } from "../CommandPaletteContent";
import {
  CommandDialog,
  CommandDialogPopup,
  CommandFooterAction,
  CommandItem,
  CommandList,
} from "../ui/command";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "./composerFocusRedirect";
import type { MessagesTimelineHistoryControls } from "./MessagesTimeline";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

export function ForkRewindPicker({
  rows,
  onRewind,
  timestampFormat,
  history,
}: {
  history: MessagesTimelineHistoryControls | undefined;
  rows: readonly MessagesTimelineRow[];
  onRewind: (turn: number, id: MessageId, restoreFiles: false) => void;
  timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- register the fork shortcut only while this is the foreground chat
  useEffect(
    () =>
      registerCommands(
        {},
        {
          view,
          capture: true,
          onKeyDown(event) {
            if (
              !event.ctrlKey ||
              !event.shiftKey ||
              event.altKey ||
              event.metaKey ||
              event.code !== "KeyR" ||
              !isMacPlatform(navigator.platform) ||
              event.isComposing ||
              getTerminalFocusOwner(view.document) !== null ||
              isPreviewFocused(view.document) ||
              isInSideChatPane(event.target) ||
              view.document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR)
            )
              return false;
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) {
              setQuery("");
              setOpen(true);
            }
          },
        },
      ),
    [view],
  );
  if (!open) return null;
  const needle = query.trim().toLowerCase();
  const choices = rows
    .flatMap((row) => {
      if (
        row.kind !== "message" ||
        row.message.role !== "user" ||
        row.revertTurnCount === undefined
      )
        return [];
      const message = row.message;
      const text =
        composerFileLinksToPlainText(
          replaceComposerContextReferences(
            resolveUserMessagePresentation(message).text,
            (reference) => reference.label,
          ),
        ).trim() ||
        message.attachments?.map((file) => file.name).join(", ") ||
        gt`Attachment`;
      if (!text.toLowerCase().includes(needle)) return [];
      return [
        {
          id: message.id,
          turn: row.revertTurnCount,
          text,
          time: formatDayAwareTimestamp(message.createdAt, timestampFormat),
        },
      ];
    })
    .reverse();
  return (
    <CommandDialog open onOpenChange={setOpen}>
      <CommandDialogPopup
        aria-label={gt`Edit from here`}
        onBackdropPointerDown={() => setOpen(false)}
      >
        <CommandPaletteContent
          aria-label={gt`Edit from here`}
          mode="none"
          items={choices}
          filter={null}
          value={query}
          onValueChange={setQuery}
          inputProps={{ placeholder: gt`Search your messages…` }}
          footerActionLabel={gt`Revert and keep changes`}
          footerTrailing={
            history?.hasMoreHistory ? (
              <CommandFooterAction
                disabled={history.loading}
                onClick={() => history.onLoadEarlier()}
              >
                {history.loading ? gt`Loading earlier turns…` : gt`Load earlier turns`}
              </CommandFooterAction>
            ) : null
          }
        >
          {choices.length === 0 ? (
            <p className="p-3 text-sm text-muted-foreground">{gt`No matching messages`}</p>
          ) : null}
          <CommandList>
            {(item: (typeof choices)[number]) => (
              <CommandItem
                key={item.id}
                value={item}
                onClick={() => {
                  setOpen(false);
                  onRewind(item.turn, item.id, false);
                }}
              >
                <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere" dir="auto">
                  {item.text}
                </span>
                <span className="text-xs text-muted-foreground">{item.time}</span>
              </CommandItem>
            )}
          </CommandList>
        </CommandPaletteContent>
      </CommandDialogPopup>
    </CommandDialog>
  );
}
