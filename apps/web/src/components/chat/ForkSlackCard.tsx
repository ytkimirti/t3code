// Fork: the Slack approval card. Draws the conversation a message or reaction lands in the
// way Slack does, with the user's draft editable in place.
/* oxlint-disable react/no-array-index-key -- rendered text segments have no identity beyond their position. */
import type { ForkSlackCard as ForkSlackCardData } from "@t3tools/contracts/orchestrationV2";
import { useGT } from "gt-react";
import { MessagesSquareIcon, PencilIcon, SendHorizontalIcon, SquareIcon } from "lucide-react";
import {
  Fragment,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { isEditableFocused } from "~/lib/editableFocus";
import { isElementOfAnyWindow, useOwnerWindow } from "~/lib/ownerWindow";
import { isInSideChatPane } from "~/lib/sideChatPane";
import { cn, isMacPlatform } from "~/lib/utils";
import { Button } from "../ui/button";

const EMOJI: Record<string, string> = {
  "+1": "👍",
  thumbsup: "👍",
  "-1": "👎",
  thumbsdown: "👎",
  heart: "❤️",
  eyes: "👀",
  white_check_mark: "✅",
  heavy_check_mark: "✔️",
  x: "❌",
  rocket: "🚀",
  tada: "🎉",
  pray: "🙏",
  fire: "🔥",
  joy: "😂",
  "100": "💯",
  raised_hands: "🙌",
  ok_hand: "👌",
  clap: "👏",
  thinking_face: "🤔",
  smile: "😄",
  slightly_smiling_face: "🙂",
  sweat_smile: "😅",
  muscle: "💪",
  wave: "👋",
  point_up: "☝️",
  warning: "⚠️",
  bug: "🐛",
  sparkles: "✨",
  saluting_face: "🫡",
  melting_face: "🫠",
};

function emojiFor(name: string): string | undefined {
  return EMOJI[name.replace(/::skin-tone-\d$/, "")];
}

function decodeEntities(text: string): string {
  return text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

function formatTime(ts: string | undefined): string {
  const seconds = Number.parseFloat(ts ?? "");
  const date = Number.isFinite(seconds) ? new Date(seconds * 1000) : new Date();
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Slack mrkdwn plus the markdown agents write: bold, italic, strike, code, links, mentions, emoji. */
function renderInline(
  text: string,
  mentionNames: ReadonlyArray<string>,
  keyPrefix: string,
): ReactNode[] {
  const names = [...mentionNames].sort((a, b) => b.length - a.length).map(escapeRegExp);
  const pattern = new RegExp(
    [
      "`([^`\\n]+)`",
      "<(https?:[^|>\\s]+)\\|([^>]+)>",
      "<(https?:[^>\\s]+)>",
      "\\[([^\\]\\n]+)\\]\\((https?:[^)\\s]+)\\)",
      "(https?:\\/\\/[^\\s<>]+[^\\s<>.,;:!?)\\]'\"])",
      "<(@[UW][A-Z0-9]+|![a-z]+|#C[A-Z0-9]+)(?:\\|([^>]*))?>",
      ...(names.length > 0
        ? [`(?<![\\p{L}\\p{N}_@#])(${names.join("|")})(?![\\p{L}\\p{N}_-])`]
        : []),
      "\\*\\*([^*\\n]+)\\*\\*",
      "(?<![\\p{L}\\p{N}])\\*([^*\\n]+)\\*(?![\\p{L}\\p{N}])",
      "(?<![\\p{L}\\p{N}])_([^_\\n]+)_(?![\\p{L}\\p{N}])",
      "(?<![\\p{L}\\p{N}])~([^~\\n]+)~(?![\\p{L}\\p{N}])",
      ":([a-z0-9_+'-]+(?:::skin-tone-\\d)?):",
    ].join("|"),
    "gu",
  );
  const nodes: ReactNode[] = [];
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > last) nodes.push(text.slice(last, start));
    const key = `${keyPrefix}-${index++}`;
    const [
      whole,
      code,
      linkUrl,
      linkLabel,
      bareSlackUrl,
      mdLabel,
      mdUrl,
      bareUrl,
      rawMention,
      rawMentionLabel,
      ...rest
    ] = match;
    const nameMatch = names.length > 0 ? rest[0] : undefined;
    const [bold2, bold1, italic, strike, emoji] = names.length > 0 ? rest.slice(1) : rest;
    const link = (href: string, label: string) => (
      <a
        key={key}
        href={href}
        target="_blank"
        rel="noreferrer"
        className="text-info hover:underline"
      >
        {label}
      </a>
    );
    if (code !== undefined) {
      nodes.push(
        <code
          key={key}
          className="rounded border border-border bg-code px-1 py-px font-mono text-xs"
        >
          {code}
        </code>,
      );
    } else if (linkUrl !== undefined) nodes.push(link(linkUrl, linkLabel ?? linkUrl));
    else if (bareSlackUrl !== undefined) nodes.push(link(bareSlackUrl, bareSlackUrl));
    else if (mdUrl !== undefined) nodes.push(link(mdUrl, mdLabel ?? mdUrl));
    else if (bareUrl !== undefined) nodes.push(link(bareUrl, bareUrl));
    else if (rawMention !== undefined || nameMatch !== undefined) {
      const label =
        nameMatch ??
        (rawMentionLabel
          ? `${rawMention?.startsWith("#") ? "#" : "@"}${rawMentionLabel}`
          : rawMention?.startsWith("!")
            ? `@${rawMention.slice(1)}`
            : (rawMention ?? whole));
      nodes.push(
        <span key={key} className="rounded bg-info/15 px-0.5 font-medium text-info">
          {label}
        </span>,
      );
    } else if (bold2 !== undefined || bold1 !== undefined) {
      nodes.push(
        <strong key={key} className="font-semibold">
          {renderInline(bold2 ?? bold1 ?? "", mentionNames, key)}
        </strong>,
      );
    } else if (italic !== undefined) {
      nodes.push(<em key={key}>{renderInline(italic, mentionNames, key)}</em>);
    } else if (strike !== undefined) {
      nodes.push(<s key={key}>{renderInline(strike, mentionNames, key)}</s>);
    } else if (emoji !== undefined) {
      nodes.push(emojiFor(emoji) ?? whole);
    } else {
      nodes.push(whole);
    }
    last = start + whole.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function SlackText({ text, mentionNames }: { text: string; mentionNames: ReadonlyArray<string> }) {
  // Code fences first; everything else line by line so quotes and bullets keep their shape.
  const parts = text.split(/```(?:[A-Za-z0-9_+-]+\n)?\n?([\s\S]*?)\n?```/g);
  return (
    <div className="text-sm leading-normal wrap-anywhere text-foreground/90">
      {parts.map((part, partIndex) =>
        partIndex % 2 === 1 ? (
          <pre
            key={partIndex}
            className="my-1 overflow-x-auto rounded border border-border bg-muted/50 px-2 py-1.5 font-mono text-xs whitespace-pre-wrap"
          >
            {part}
          </pre>
        ) : (
          <Fragment key={partIndex}>
            {part.split("\n").map((line, lineIndex, lines) => {
              const key = `${partIndex}-${lineIndex}`;
              const quote = /^(?:>|&gt;)\s?(.*)$/.exec(line);
              const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
              const content = renderInline(quote?.[1] ?? bullet?.[1] ?? line, mentionNames, key);
              if (quote) {
                return (
                  <div
                    key={key}
                    className="border-s-4 border-foreground/20 ps-2 text-foreground/75"
                  >
                    {content}
                  </div>
                );
              }
              if (bullet) {
                return (
                  <div key={key} className="flex gap-1.5 ps-1">
                    <span>•</span>
                    <span className="min-w-0">{content}</span>
                  </div>
                );
              }
              return (
                <Fragment key={key}>
                  {content}
                  {lineIndex < lines.length - 1 ? <br /> : null}
                </Fragment>
              );
            })}
          </Fragment>
        ),
      )}
    </div>
  );
}

/* oxlint-disable shadcn/no-raw-colors -- Slack's mark keeps its brand colors in every theme. */
function SlackLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className}>
      <path
        fill="#E01E5A"
        d="M5.042 15.165a2.528 2.528 0 0 1-2.52 2.523A2.528 2.528 0 0 1 0 15.165a2.527 2.527 0 0 1 2.522-2.52h2.52v2.52zM6.313 15.165a2.527 2.527 0 0 1 2.521-2.52 2.527 2.527 0 0 1 2.521 2.52v6.313A2.528 2.528 0 0 1 8.834 24a2.528 2.528 0 0 1-2.521-2.522v-6.313z"
      />
      <path
        fill="#36C5F0"
        d="M8.834 5.042a2.528 2.528 0 0 1-2.521-2.52A2.528 2.528 0 0 1 8.834 0a2.528 2.528 0 0 1 2.521 2.522v2.52H8.834zM8.834 6.313a2.528 2.528 0 0 1 2.521 2.521 2.528 2.528 0 0 1-2.521 2.521H2.522A2.528 2.528 0 0 1 0 8.834a2.528 2.528 0 0 1 2.522-2.521h6.312z"
      />
      <path
        fill="#2EB67D"
        d="M18.956 8.834a2.528 2.528 0 0 1 2.522-2.521A2.528 2.528 0 0 1 24 8.834a2.528 2.528 0 0 1-2.522 2.521h-2.522V8.834zM17.688 8.834a2.528 2.528 0 0 1-2.523 2.521 2.527 2.527 0 0 1-2.52-2.521V2.522A2.527 2.527 0 0 1 15.165 0a2.528 2.528 0 0 1 2.523 2.522v6.312z"
      />
      <path
        fill="#ECB22E"
        d="M15.165 18.956a2.528 2.528 0 0 1 2.523 2.522A2.528 2.528 0 0 1 15.165 24a2.527 2.527 0 0 1-2.52-2.522v-2.522h2.52zM15.165 17.688a2.527 2.527 0 0 1-2.52-2.523 2.526 2.526 0 0 1 2.52-2.52h6.313A2.527 2.527 0 0 1 24 15.165a2.528 2.528 0 0 1-2.522 2.523h-6.313z"
      />
    </svg>
  );
}
/* oxlint-enable shadcn/no-raw-colors */

function Avatar({ name, url }: { name: string; url: string | undefined }) {
  return url ? (
    <img
      src={url}
      alt=""
      className="size-9 shrink-0 rounded-lg object-cover"
      referrerPolicy="no-referrer"
    />
  ) : (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted font-semibold text-muted-foreground text-sm">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

// Slack folds a run of messages from one person into one block when they are minutes apart.
const GROUP_WINDOW_SECONDS = 5 * 60;

function continuesGroup(
  previous: { author: string; ts: string } | undefined,
  message: { author: string; ts: string },
): boolean {
  if (!previous || previous.author !== message.author) return false;
  const gap = Number.parseFloat(message.ts) - Number.parseFloat(previous.ts);
  return Number.isFinite(gap) && gap >= 0 && gap < GROUP_WINDOW_SECONDS;
}

function MessageRow(props: {
  author: string;
  avatarUrl: string | undefined;
  ts: string | undefined;
  compact?: boolean;
  badge?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  if (props.compact) {
    return (
      <div className={cn("group/msg flex gap-2.5 px-4 py-0.5", props.className)}>
        <span className="w-9 shrink-0 pt-0.5 text-end text-3xs text-muted-foreground tabular-nums opacity-0 group-hover/msg:opacity-100">
          {formatTime(props.ts)}
        </span>
        <div className="min-w-0 flex-1">{props.children}</div>
      </div>
    );
  }
  return (
    <div className={cn("group/msg flex gap-2.5 px-4 pt-2 pb-0.5", props.className)}>
      <Avatar name={props.author} url={props.avatarUrl} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2 leading-5">
          <span className="font-bold text-sm text-foreground">{props.author}</span>
          <span className="text-2xs text-muted-foreground tabular-nums">
            {formatTime(props.ts)}
          </span>
          {props.badge}
        </div>
        {props.children}
      </div>
    </div>
  );
}

/** A key press meant for the card: nothing editable, no menu or dialog has it. */
function isCardShortcutTarget(target: EventTarget | null): boolean {
  if (isInSideChatPane(target) || isEditableFocused(target)) return false;
  return !(
    isElementOfAnyWindow(target) &&
    target.closest(
      '[role="dialog"], [aria-modal="true"], [role="menu"], [role="combobox"], [data-slot$="popup"]',
    )
  );
}

export interface ForkSlackApprovalProps {
  card: ForkSlackCardData;
  draft: string;
  initialDraft: string | undefined;
  disabled: boolean;
  /** The answer is on its way to the server. */
  responding: boolean;
  shortcutsEnabled: boolean;
  onDraftChange: (value: string) => void;
  onApprove: () => void;
  onCancel: () => void;
  onStop: (() => void) | undefined;
}

// Keys and clicks meant for the composer just before the card replaced it must not edit, send
// or cancel the message, so the card takes input only after a quiet moment: typing restarts it.
const ARM_DELAY_MS = 1200;
// A choice that never reaches the server (it returned early) unlocks the card again.
const CHOICE_UNLOCK_MS = 3000;
// After an answer is sent the request closes shortly; if it is still here, sending failed.
const SENT_UNLOCK_MS = 1500;

/**
 * The Slack approval card: the conversation drawn like Slack, the user's message in place
 * and editable, and the send and cancel actions. It stands in for the composer while open;
 * Send submits the composer form, so a message goes out through the normal answer path.
 */
export function ForkSlackApproval(props: ForkSlackApprovalProps) {
  const { card, draft } = props;
  const gt = useGT();
  const ownerDocument = useOwnerWindow().document;
  const isMessage = card.kind === "message";
  const [editing, setEditing] = useState(false);
  // A choice is answered a moment later; an edit in between would replace it with the draft.
  // It stays locked while the answer is sent and unlocks if sending fails.
  const [choice, setChoice] = useState<"none" | "chosen" | "sending" | "sent">("none");
  if (choice === "chosen" && props.responding) setChoice("sending");
  if (choice === "sending" && !props.responding) setChoice("sent");
  const [armed, setArmed] = useState(false);
  const disabled = props.disabled || choice !== "none" || !armed;
  if (editing && disabled) setEditing(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const sendButtonRef = useRef<HTMLButtonElement>(null);
  const canSend = isMessage ? draft.trim().length > 0 && !disabled : !disabled;
  const modKey = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl";

  const approve = () => {
    if (!canSend) return;
    setChoice("chosen");
    if (isMessage) {
      const button = sendButtonRef.current;
      button?.form?.requestSubmit(button);
    } else {
      props.onApprove();
    }
  };
  const cancel = () => {
    setChoice("chosen");
    setEditing(false);
    props.onCancel();
  };
  const onShortcut = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat) return;
    if (!isCardShortcutTarget(event.target)) return;
    if (
      event.key === "Enter" &&
      (event.metaKey || event.ctrlKey) &&
      !event.shiftKey &&
      !event.altKey
    ) {
      event.preventDefault();
      approve();
      return;
    }
    if (isMessage && !disabled && !event.metaKey && !event.ctrlKey && !event.altKey) {
      if (event.key === "e" || event.key === "E") {
        event.preventDefault();
        setEditing(true);
      }
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens on the document for the card's shortcuts while the composer editor is hidden behind it
  useEffect(() => {
    if (!props.shortcutsEnabled || !armed) return;
    const handler = (event: globalThis.KeyboardEvent) => onShortcut(event);
    ownerDocument.addEventListener("keydown", handler);
    return () => ownerDocument.removeEventListener("keydown", handler);
  }, [armed, ownerDocument, props.shortcutsEnabled]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer arms the card once input meant for the composer has passed
  useEffect(() => {
    if (armed) return;
    let timer = window.setTimeout(() => setArmed(true), ARM_DELAY_MS);
    const restart = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setArmed(true), ARM_DELAY_MS);
    };
    ownerDocument.addEventListener("keydown", restart, true);
    return () => {
      window.clearTimeout(timer);
      ownerDocument.removeEventListener("keydown", restart, true);
    };
  }, [armed, ownerDocument]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer unlocks a choice that never reached the server or whose request outlived a failed send
  useEffect(() => {
    if (choice !== "chosen" && choice !== "sent") return;
    const timer = window.setTimeout(
      () => setChoice("none"),
      choice === "chosen" ? CHOICE_UNLOCK_MS : SENT_UNLOCK_MS,
    );
    return () => window.clearTimeout(timer);
  }, [choice]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- takes focus off the composer editor this card just hid, before the next key can reach it
  useLayoutEffect(() => {
    const root = rootRef.current;
    const active = ownerDocument.activeElement;
    if (!root || root.contains(active)) return;
    if (root.closest("form")?.contains(active)) root.focus({ preventScroll: true });
  }, [ownerDocument]);

  const reactionEmoji = card.emoji ? (emojiFor(card.emoji) ?? `:${card.emoji}:`) : "";

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      data-fork-slack-card={card.kind}
      className="flex min-w-0 flex-col outline-none"
    >
      <div className="flex h-10 items-center gap-2 border-border/70 border-b px-4">
        <SlackLogo className="size-3.5 shrink-0" />
        <span className="truncate font-semibold text-sm text-foreground">{card.target}</span>
        {card.inThread ? (
          <span className="flex shrink-0 items-center gap-1 rounded-full bg-foreground/[0.06] px-2 py-0.5 text-2xs text-muted-foreground">
            <MessagesSquareIcon className="size-3" />
            {gt({ context: "a Slack message thread" })`Thread`}
          </span>
        ) : null}
      </div>

      {/* Reversed so it opens scrolled to the newest message, where the draft is. */}
      <div className="flex max-h-[min(28rem,55dvh)] flex-col-reverse overflow-y-auto overscroll-contain [mask-image:linear-gradient(to_bottom,transparent,black_1rem)]">
        <div className="py-2">
          {card.context.length === 0 && !isMessage ? (
            <p className="px-4 py-2 text-muted-foreground text-xs">
              {gt`Couldn't load the message this reaction goes on.`}
            </p>
          ) : null}
          {card.context.map((message, index) => {
            const reacted = !isMessage && message.ts === card.reactTs;
            return (
              <MessageRow
                key={message.ts}
                author={message.author}
                avatarUrl={message.avatarUrl}
                ts={message.ts}
                compact={!reacted && continuesGroup(card.context[index - 1], message)}
                className={cn(
                  "hover:bg-foreground/[0.025]",
                  reacted && "mx-2 rounded-lg bg-warning/8 px-2 hover:bg-warning/8",
                )}
              >
                <SlackText text={decodeEntities(message.text)} mentionNames={card.mentionNames} />
                {reacted ? (
                  <span
                    className={cn(
                      "mt-1 mb-0.5 inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs",
                      card.kind === "reaction_add"
                        ? "border-info/50 bg-info/12 font-medium text-info"
                        : "border-border text-muted-foreground line-through",
                    )}
                  >
                    <span className="text-sm leading-none">{reactionEmoji}</span>
                    <span>1</span>
                  </span>
                ) : null}
              </MessageRow>
            );
          })}
          {isMessage ? (
            <DraftMessage
              card={card}
              draft={draft}
              initialDraft={props.initialDraft}
              editing={editing}
              disabled={disabled}
              modKey={modKey}
              onEditingChange={setEditing}
              onDraftChange={props.onDraftChange}
              onSend={approve}
            />
          ) : null}
        </div>
      </div>

      <div className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 border-border/70 border-t px-4 py-2">
        {props.onStop ? (
          <Button
            type="button"
            size="xs"
            variant="ghost-muted"
            title={gt`Stop the agent`}
            disabled={!armed}
            onClick={props.onStop}
          >
            <SquareIcon className="fill-current" />
            {gt({ context: "verb, stops the agent" })`Stop`}
          </Button>
        ) : null}
        <p className="min-w-0 flex-1 text-2xs text-muted-foreground">
          {isMessage
            ? editing
              ? gt`Enter or Esc to finish editing, Shift+Enter for a new line`
              : props.shortcutsEnabled
                ? gt`Sends as you. Click the message or press E to edit it.`
                : gt`Sends as you. Click the message to edit it.`
            : card.kind === "reaction_add"
              ? gt`Reacts as you.`
              : gt`Removes your reaction.`}
        </p>
        <div className="ms-auto flex items-center gap-1.5">
          <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={cancel}>
            {isMessage ? gt`Don't send` : gt`Don't react`}
          </Button>
          <Button
            ref={sendButtonRef}
            type={isMessage ? "submit" : "button"}
            size="sm"
            disabled={!canSend}
            // The lock disables this button, and a disabled button no longer submits its form
            // once the click ends. So the click submits right away, before the lock renders.
            onClick={(event) => {
              event.preventDefault();
              approve();
            }}
          >
            {isMessage ? (
              <>
                <SendHorizontalIcon />
                {gt({ context: "verb, posts a Slack message" })`Send`}
              </>
            ) : card.kind === "reaction_add" ? (
              <>
                <span className="text-sm leading-none">{reactionEmoji}</span>
                {gt({ context: "verb, adds a Slack reaction" })`React`}
              </>
            ) : (
              gt`Remove reaction`
            )}
            {props.shortcutsEnabled ? (
              <kbd className="-me-1 rounded bg-primary-foreground/15 px-1 font-medium font-sans text-primary-foreground/80 text-xs">
                {modKey}↵
              </kbd>
            ) : null}
          </Button>
        </div>
      </div>
    </div>
  );
}

function DraftMessage(props: {
  card: ForkSlackCardData;
  draft: string;
  initialDraft: string | undefined;
  editing: boolean;
  disabled: boolean;
  modKey: string;
  onEditingChange: (editing: boolean) => void;
  onDraftChange: (value: string) => void;
  onSend: () => void;
}) {
  const { card, draft } = props;
  const gt = useGT();
  const editing = props.editing && !props.disabled;
  const { initialDraft } = props;
  const edited = initialDraft !== undefined && draft !== initialDraft;
  const badge = (
    <>
      <span className="rounded bg-info/12 px-1.5 py-px font-semibold text-3xs text-info uppercase tracking-wide">
        {gt({ context: "an unsent message" })`Draft`}
      </span>
      {edited ? (
        <span className="text-2xs text-muted-foreground">
          {gt({ context: "marks a changed message" })`(edited)`}
        </span>
      ) : null}
      {edited && !props.disabled ? (
        <button
          type="button"
          className="cursor-pointer text-2xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          // Keeps the edit box open: a blur would close it before the click lands.
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => props.onDraftChange(initialDraft)}
        >
          {gt`Undo edits`}
        </button>
      ) : null}
    </>
  );
  return (
    <MessageRow
      author={card.me.name}
      avatarUrl={card.me.avatarUrl}
      ts={undefined}
      badge={badge}
      className="relative mx-2 mt-1 rounded-lg bg-info/[0.06] px-2 pb-2"
    >
      {editing ? (
        <textarea
          ref={(element) => {
            // Opens with the caret after the text, the way Slack's edit box does.
            if (!element || element === element.ownerDocument.activeElement) return;
            element.focus();
            element.setSelectionRange(element.value.length, element.value.length);
          }}
          value={draft}
          aria-label={gt`Slack message`}
          rows={2}
          className="mt-1 block max-h-72 min-h-16 w-full resize-none rounded-md border border-foreground/15 bg-transparent px-2.5 py-2 text-sm leading-normal text-foreground outline-none [field-sizing:content] focus:border-foreground/30"
          onChange={(event) => props.onDraftChange(event.target.value)}
          onBlur={() => props.onEditingChange(false)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (
              event.key === "Enter" &&
              (event.metaKey || event.ctrlKey) &&
              !event.shiftKey &&
              !event.altKey
            ) {
              event.preventDefault();
              props.onEditingChange(false);
              props.onSend();
              return;
            }
            if (event.key === "Escape" || (event.key === "Enter" && !event.shiftKey)) {
              event.preventDefault();
              event.stopPropagation();
              props.onEditingChange(false);
            }
          }}
        />
      ) : (
        <>
          <div
            className={cn("rounded-sm", !props.disabled && "cursor-text")}
            onClick={(event) => {
              if (props.disabled) return;
              if (event.target instanceof Element && event.target.closest("a")) return;
              props.onEditingChange(true);
            }}
          >
            {draft.trim().length > 0 ? (
              <SlackText text={draft} mentionNames={card.mentionNames} />
            ) : (
              <p className="text-muted-foreground text-sm italic">{gt`Empty message`}</p>
            )}
          </div>
          {props.disabled ? null : (
            <span className="absolute -top-2.5 end-3 rounded-md opacity-0 shadow-sm transition-opacity group-hover/msg:opacity-100 has-focus-visible:opacity-100">
              <Button
                type="button"
                size="icon-xs"
                variant="outline"
                aria-label={gt`Edit message`}
                title={gt`Edit message (E)`}
                onClick={() => props.onEditingChange(true)}
              >
                <PencilIcon />
              </Button>
            </span>
          )}
        </>
      )}
    </MessageRow>
  );
}
