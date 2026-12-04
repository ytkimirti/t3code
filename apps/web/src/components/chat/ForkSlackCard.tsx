// Fork: the Slack approval card. Draws the conversation a message or reaction lands in the
// way Slack does, with the user's draft (edited in the composer) as a live preview.
/* oxlint-disable react/no-array-index-key -- rendered text segments have no identity beyond their position. */
import type { ForkSlackCard as ForkSlackCardData } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Fragment, type ReactNode } from "react";
import { cn } from "~/lib/utils";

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

function Avatar({ name, url }: { name: string; url: string | undefined }) {
  return url ? (
    <img
      src={url}
      alt=""
      className="size-8 shrink-0 rounded-md object-cover"
      referrerPolicy="no-referrer"
    />
  ) : (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted font-semibold text-muted-foreground text-xs">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function SlackMessage(props: {
  author: string;
  avatarUrl: string | undefined;
  ts: string | undefined;
  text: string;
  mentionNames: ReadonlyArray<string>;
  badge?: ReactNode;
  reaction?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex gap-2 rounded-md px-2 py-1.5", props.className)}>
      <Avatar name={props.author} url={props.avatarUrl} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-1.5">
          <span className="font-bold text-sm text-foreground">{props.author}</span>
          <span className="text-2xs text-muted-foreground">{formatTime(props.ts)}</span>
          {props.badge}
        </div>
        <SlackText text={props.text} mentionNames={props.mentionNames} />
        {props.reaction}
      </div>
    </div>
  );
}

export function ForkSlackCard({ card, draft }: { card: ForkSlackCardData; draft: string }) {
  const gt = useGT();
  const isReaction = card.kind !== "message";
  const reactionEmoji = card.emoji ? (emojiFor(card.emoji) ?? `:${card.emoji}:`) : "";
  return (
    <div className="mt-1.5 overflow-hidden rounded-lg border border-border bg-background/70">
      <div className="flex items-center gap-1.5 border-border border-b px-3 py-1.5 text-xs">
        <span className="font-semibold text-foreground">{card.target}</span>
        {card.inThread ? <span className="text-muted-foreground">{gt("Thread")}</span> : null}
      </div>
      <div className="flex max-h-80 flex-col overflow-y-auto py-1">
        {card.context.length === 0 && isReaction ? (
          <p className="px-3 py-2 text-muted-foreground text-xs">
            {gt("Couldn't load the message this reaction goes on.")}
          </p>
        ) : null}
        {card.context.map((message) => {
          const reacted = isReaction && message.ts === card.reactTs;
          return (
            <SlackMessage
              key={message.ts}
              author={message.author}
              avatarUrl={message.avatarUrl}
              ts={message.ts}
              text={decodeEntities(message.text)}
              mentionNames={card.mentionNames}
              className={cn(reacted && "bg-warning/10")}
              reaction={
                reacted ? (
                  <span
                    className={cn(
                      "mt-1 inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-xs",
                      card.kind === "reaction_add"
                        ? "border-info/60 bg-info/15 text-info"
                        : "border-border text-muted-foreground line-through",
                    )}
                  >
                    {reactionEmoji} <span>1</span>
                  </span>
                ) : undefined
              }
            />
          );
        })}
        {!isReaction ? (
          <SlackMessage
            author={card.me.name}
            avatarUrl={card.me.avatarUrl}
            ts={undefined}
            text={draft}
            mentionNames={card.mentionNames}
            className="mx-1 border border-info/40 border-dashed bg-info/5"
            badge={
              <span className="rounded bg-info/15 px-1 font-medium text-3xs text-info uppercase tracking-wide">
                {gt("Preview")}
              </span>
            }
          />
        ) : null}
      </div>
    </div>
  );
}
