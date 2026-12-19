import { isMacPlatform } from "~/lib/utils";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "./composerFocusRedirect";

const sourceSelector = "[data-assistant-citation-source]";
const passageSelector = "p, li, pre, h1, h2, h3, h4, h5, h6, td, th";

export function installReplySelection(viewport: HTMLElement, cite: () => void) {
  const doc = viewport.ownerDocument;
  if (!isMacPlatform(doc.defaultView?.navigator.platform ?? "")) return;
  let passage: HTMLElement | null = null;
  let origin: HTMLElement | null = null;
  const end = () => {
    passage?.closest(sourceSelector)?.removeAttribute("aria-keyshortcuts");
    passage = null;
  };
  const select = (block: HTMLElement) => {
    const source = block.closest<HTMLElement>(sourceSelector);
    if (!source) return;
    end();
    source.focus({ preventScroll: true });
    // The global type-to-focus listener leaves these keys to the focused reply.
    source.setAttribute("aria-keyshortcuts", "H J K L Shift+H Shift+L Enter Escape");
    passage = block;
    doc.getSelection()?.selectAllChildren(block);
    block.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const passages = () =>
    Array.from(viewport.querySelectorAll<HTMLElement>(sourceSelector)).flatMap((source) => {
      const blocks = Array.from(source.querySelectorAll<HTMLElement>(passageSelector)).filter(
        (block) =>
          !block.querySelector(passageSelector) &&
          block.textContent.trim() &&
          block.getClientRects().length > 0,
      );
      return blocks.length ? blocks : [source];
    });
  const handle = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.metaKey) return;
    const active = doc.activeElement;
    const selection = doc.getSelection();
    if (!selection || !active) return;
    if (event.ctrlKey && event.shiftKey && event.code === "KeyV") {
      if (
        event.repeat ||
        active.closest(
          '[data-keybinding-capture], [data-side-chat-pane], [data-terminal-owner], input, textarea, select, [data-v2-item-type="secret_request"]',
        ) ||
        (active.closest("[contenteditable]") &&
          !active.closest('[data-testid="composer-editor"]')) ||
        doc.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR) ||
        !viewport.getClientRects().length
      )
        return;
      const bounds = viewport.getBoundingClientRect();
      const block = passages().findLast((element) => {
        const rect = element.getBoundingClientRect();
        return rect.bottom > bounds.top && rect.top < bounds.bottom;
      });
      if (!block) return;
      if (!passage) origin = active as HTMLElement;
      select(block);
    } else {
      if (event.ctrlKey || !passage || active !== passage.closest(sourceSelector)) return;
      const key = event.key.toLowerCase();
      if (key === "escape") {
        end();
        selection.removeAllRanges();
        origin?.focus({ preventScroll: true });
      } else if (key === "enter") {
        if (!event.repeat) cite();
      } else if (key === "j" || key === "k" || key === "arrowup" || key === "arrowdown") {
        const blocks = passages();
        const next = blocks[blocks.indexOf(passage) + (key === "k" || key === "arrowup" ? -1 : 1)];
        if (next) select(next);
      } else if (key === "h" || key === "l" || key === "arrowleft" || key === "arrowright") {
        if (!selection.anchorNode || !selection.focusNode) return;
        const range = selection.getRangeAt(0).cloneRange();
        const { startContainer, startOffset, endContainer, endOffset } = range;
        if (event.shiftKey)
          selection.setBaseAndExtent(endContainer, endOffset, startContainer, startOffset);
        else selection.setBaseAndExtent(startContainer, startOffset, endContainer, endOffset);
        selection.modify(
          "extend",
          key === "h" || key === "arrowleft" ? "backward" : "forward",
          key.startsWith("arrow") ? "character" : "word",
        );
        if (selection.isCollapsed || !active.contains(selection.focusNode)) {
          selection.removeAllRanges();
          selection.addRange(range);
        }
      } else return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  doc.addEventListener("keydown", handle, true);
  doc.addEventListener("pointerdown", end, true);
  doc.addEventListener("focusin", end, true);
  return () => {
    end();
    doc.removeEventListener("keydown", handle, true);
    doc.removeEventListener("pointerdown", end, true);
    doc.removeEventListener("focusin", end, true);
  };
}
