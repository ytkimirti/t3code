import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import {
  ArrowDownWideNarrowIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsRightIcon,
  Clock3Icon,
  ScissorsIcon,
} from "lucide-react";
import { useState } from "react";
import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { cn } from "../../lib/utils";
import { useFilesystemReadAccess } from "../../state/filesystem";
import { useEnvironmentQuery } from "../../state/query";
import { getProjectFileQueryAtom } from "../files/projectFilesQueryState";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import {
  readContext,
  rowsAt,
  sources,
  tokensK,
  type History,
  type Source,
  type Entry,
} from "./ForkContextMeter.logic";

const colors = {
  system: "bg-slate-400",
  user: "bg-cyan-500",
  assistant: "bg-violet-500",
  call: "bg-amber-400",
  result: "bg-blue-500",
  summary: "bg-emerald-500",
};
const fills = {
  system: "fill-slate-400",
  user: "fill-cyan-500",
  assistant: "fill-violet-500",
  call: "fill-amber-400",
  result: "fill-blue-500",
  summary: "fill-emerald-500",
};

type MeterProps = {
  used: number;
  limit: number;
  environmentId: EnvironmentId;
  cwd: string | null;
  session: string | null | undefined;
};
export function ForkContextMeter(props: MeterProps) {
  const { used, limit, session, cwd } = props;
  const gt = useGT();
  const locale = useFormattingLocale();
  const [readings, setReadings] = useState([used]);
  if (readings.at(-1) !== used) setReadings([...readings.slice(-23), used]);
  const percent = Math.min(100, (100 * used) / limit);
  const tokens = tokensK(used, locale);
  const detail = gt`${{ used: tokens }} of ${{ max: tokensK(limit, locale) }} tokens`;
  const fallback = <Overview detail={detail} readings={readings} percent={percent} />;
  return (
    <Popover>
      <PopoverTrigger
        aria-label={gt`Freehand context: ${{ detail }}`}
        render={
          <Button
            size="xs"
            variant="ghost-muted"
            className="shrink-0 [-webkit-app-region:no-drag]"
          />
        }
      >
        <svg
          aria-hidden
          className="size-3.5 -rotate-90"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
        >
          <circle cx="8" cy="8" r="6" opacity="0.22" />
          <circle cx="8" cy="8" r="6" pathLength="100" strokeDasharray={`${percent} 100`} />
        </svg>
        <span dir="ltr" className="tabular-nums">
          {tokens}
        </span>
      </PopoverTrigger>
      <PopoverPopup align="end" padding="none">
        {session && cwd && /^\d{8}-\d{6}-[a-f0-9]{6}$/.test(session) ? (
          <SessionMap {...props} cwd={cwd} session={session} fallback={fallback} />
        ) : (
          fallback
        )}
      </PopoverPopup>
    </Popover>
  );
}

function SessionMap({
  environmentId,
  session,
  cwd,
  used,
  limit,
  fallback,
}: MeterProps & { session: string; cwd: string; fallback: React.ReactNode }) {
  const { canReadFiles } = useFilesystemReadAccess(environmentId);
  const query = useEnvironmentQuery(
    canReadFiles
      ? revisionedQuery(
          getProjectFileQueryAtom(
            environmentId,
            cwd,
            `~/.freehand/trace/${session}/context-map.json`,
          ),
          String(used),
        )
      : null,
  );
  // Equal-sized calls don't emit a new usage reading. Only refresh while mounted.
  useLiveRefresh(
    () => {
      if (!query.isPending) query.refresh();
    },
    { enabled: canReadFiles, key: `context:${environmentId}:${session}`, intervalMs: 10_000 },
  );
  return (
    <ContextDetails
      contents={canReadFiles && !query.data?.truncated ? query.data?.contents : undefined}
      pending={canReadFiles && query.isPending}
      used={used}
      limit={limit}
      fallback={fallback}
    />
  );
}

export function ContextDetails({
  contents,
  pending,
  used,
  limit,
  fallback,
}: {
  contents: string | undefined;
  pending: boolean;
  used: number;
  limit: number;
  fallback: React.ReactNode;
}) {
  const [previous, setPrevious] = useState<History | null>(null);
  const [text, setText] = useState<string>();
  if (text !== contents) {
    setText(contents);
    if (contents) setPrevious(readContext(contents));
  }
  // The revision atom briefly serves its previous success before marking it pending.
  // Keep the explorer mounted across both phases, without labeling stale data as live.
  const stale = !pending && (!contents || previous?.calls.at(-1)?.used !== used);
  return (
    <>
      {!previous || stale ? fallback : null}
      {previous ? (
        <div hidden={stale}>
          <Explorer history={previous} limit={limit} />
        </div>
      ) : null}
    </>
  );
}

function Overview({
  detail,
  readings,
  percent,
}: {
  detail: string;
  readings: number[];
  percent: number;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const peak = Math.max(1, ...readings);
  return (
    <div className="w-80 max-w-[calc(100vw-2rem)] space-y-3 p-4 text-xs tabular-nums">
      <div className="flex items-center justify-between gap-2">
        <PopoverTitle>{gt`Context window`}</PopoverTitle>
        <span>{gt`${{ used: Math.round(percent) }}% used`}</span>
      </div>
      <div>
        <div className="mb-1.5 h-1.5 overflow-hidden rounded-full bg-muted-foreground/15" dir="ltr">
          <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
        </div>
        {detail}
      </div>
      {readings.length > 1 ? (
        <div>
          <div className="mb-1 flex justify-between gap-2 text-muted-foreground">
            <span>{gt`Recent changes in this view`}</span>
            <span dir="ltr">
              {tokensK(readings[0]!, locale)} → {tokensK(readings.at(-1)!, locale)}
            </span>
          </div>
          <svg aria-hidden viewBox="0 0 240 44" className="w-full text-primary">
            <polyline
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinejoin="round"
              points={readings
                .map(
                  (value, i) =>
                    `${2 + (236 * i) / (readings.length - 1)},${42 - (40 * value) / peak}`,
                )
                .join(" ")}
            />
          </svg>
        </div>
      ) : null}
      <p className="leading-relaxed text-muted-foreground">{gt`Only the total is available for this call. Freehand may shorten tool results or summarize older messages.`}</p>
    </div>
  );
}

function Timeline({
  history,
  index,
  select,
}: {
  history: History;
  index: number;
  select: (index: number) => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const calls = history.calls;
  const peak = calls.reduce((max, c) => Math.max(max, c.used), 1);
  const paths = sources
    .map((source, j) => {
      const heights = calls.map(
        (call) =>
          100 -
          (100 *
            sources.slice(0, j + 1).reduce((sum, key) => sum + call.totals[key], 0) *
            call.scale) /
            peak,
      );
      return {
        source,
        d: `M0 100 ${heights.map((height, i) => `V${height.toFixed(2)} H${i + 1}`).join(" ")} V100 Z`,
      };
    })
    .reverse();
  return (
    <div
      className="relative h-24 rounded-sm has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-ring"
      dir="ltr"
    >
      <svg
        aria-hidden
        className="h-full w-full rounded-sm bg-muted-foreground/5"
        viewBox={`0 0 ${calls.length} 100`}
        preserveAspectRatio="none"
      >
        {paths.map(({ source, d }) => (
          <path key={source} d={d} className={fills[source]} />
        ))}
        <path
          d={`M0 50 H${calls.length}`}
          stroke="currentColor"
          vectorEffect="non-scaling-stroke"
          strokeDasharray="3 4"
          opacity=".15"
        />
        <rect
          x={index + 1}
          width={calls.length - index - 1}
          height="100"
          className="fill-popover/60"
        />
      </svg>
      {calls.map((call, i) =>
        call.cuts.length ? (
          <span
            key={`${call.n}:${call.change}`}
            style={{ left: `${(100 * (i + 0.5)) / calls.length}%` }}
            className="absolute -top-0.5 size-1.5 -translate-x-1/2 rotate-45 rounded-xs bg-error ring-1 ring-popover"
          />
        ) : null,
      )}
      <span
        className="absolute inset-y-0 w-px bg-foreground/75"
        style={{ left: `${(100 * (index + 0.5)) / calls.length}%` }}
      >
        <span
          className="absolute -left-1 size-2.5 -translate-y-1/2 rounded-full border-2 border-popover bg-foreground"
          style={{ top: `${100 - (100 * calls[index]!.used) / peak}%` }}
        />
      </span>
      <input
        type="range"
        min={0}
        max={calls.length - 1}
        value={index}
        aria-label={gt`Model call`}
        aria-valuetext={gt`Call ${{ number: calls[index]!.n }} · ${{ tokens: tokensK(calls[index]!.used, locale) }}`}
        onChange={(event) => select(event.currentTarget.valueAsNumber)}
        className="absolute inset-0 size-full cursor-ew-resize opacity-0"
      />
    </div>
  );
}

function editDelta(value: number, locale: string | undefined) {
  return `${value < 0 ? "−" : value > 0 ? "+" : ""}${tokensK(Math.abs(value), locale)}`;
}

function Explorer({ history, limit }: { history: History; limit: number }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const [selected, setSelected] = useState<number | null>(null);
  const [filter, setFilter] = useState<Source | null>(null);
  const [removed, setRemoved] = useState(false);
  const [largest, setLargest] = useState(false);
  const { calls } = history;
  const last = calls.length - 1;
  const index = Math.min(selected ?? last, last);
  const call = calls[index]!;
  const select = (i: number) => {
    setSelected(i === last ? null : i);
    setFilter(null);
  };
  const rows = rowsAt(history, index);
  const matches = rows.filter((row) => !filter || row.source === filter);
  const visible = largest ? matches.toSorted((a, b) => b.tokens - a.tokens) : matches.toReversed();
  const changes = calls
    .map((item, i) => ({ item, i }))
    .filter(({ item }) => item.cuts.length)
    .reverse();
  const delta = index ? call.used - calls[index - 1]!.used : 0;
  const labels = {
    system: gt`Instructions`,
    user: gt`You`,
    assistant: gt`Assistant`,
    call: gt`Tool calls`,
    result: gt`Tool results`,
    summary: gt`Summary`,
  };
  const names = {
    ...labels,
    definitions: gt`Tool definitions`,
    media: gt`Attachment`,
    reasoning: gt`Reasoning`,
    call: gt`Tool call`,
    result: gt`Tool result`,
  };
  const title = (row: Entry) => row.title || names[row.kind];
  const percent = Math.round((100 * call.used) / limit);
  return (
    <div className="w-[32rem] max-w-[calc(100vw-1.5rem)] text-xs tabular-nums">
      <div className="space-y-3 px-4 pt-4 pb-3">
        <div className="flex items-center justify-between gap-2">
          <PopoverTitle>{gt`Context window`}</PopoverTitle>
          <span className="text-muted-foreground">
            {gt`${{ used: percent }}% used`} ·{" "}
            {gt`${{ free: tokensK(Math.max(0, limit - call.used), locale) }} free`}
          </span>
        </div>
        <div>
          <div className="mb-2 flex items-baseline gap-1.5" dir="ltr">
            <strong className="text-2xl leading-none font-semibold tracking-tight">
              {call.change === "estimate" ? "≈" : ""}
              {tokensK(call.used, locale)}
            </strong>
            <span className="text-muted-foreground">
              / {gt`${{ limit: tokensK(limit, locale) }} tokens`}
            </span>
            {delta !== 0 ? (
              <span
                className={cn(
                  "ms-auto font-medium",
                  delta < 0 ? "text-success" : "text-muted-foreground",
                )}
              >
                {delta > 0 ? "+" : "−"}
                {tokensK(Math.abs(delta), locale)}
              </span>
            ) : null}
          </div>
          <div className="flex h-2 overflow-hidden rounded-full bg-muted-foreground/15" dir="ltr">
            {sources.map((key) => (
              <span
                key={key}
                className={colors[key]}
                style={{ width: `${(100 * call.totals[key] * call.scale) / limit}%` }}
              />
            ))}
          </div>
        </div>
        {calls.length > 1 ? (
          <div>
            <div className="mb-2 flex items-center gap-1">
              <Button
                size="icon-micro"
                variant="ghost-muted"
                aria-label={gt`Previous call`}
                disabled={!index}
                onClick={() => select(index - 1)}
              >
                <ChevronLeftIcon />
              </Button>
              <span className="font-medium">
                {call.change === "estimate" ? gt`After compaction` : gt`Call ${{ number: call.n }}`}
              </span>
              <Button
                size="icon-micro"
                variant="ghost-muted"
                aria-label={gt`Next call`}
                disabled={index === last}
                onClick={() => select(index + 1)}
              >
                <ChevronRightIcon />
              </Button>
              {index === last ? (
                <span className="text-muted-foreground">{gt`Latest`}</span>
              ) : (
                <Button variant="ghost-muted" size="micro" onClick={() => select(last)}>
                  {gt`Latest`}
                  <ChevronsRightIcon />
                </Button>
              )}
              {changes.length ? (
                <button
                  type="button"
                  className="ms-auto flex cursor-pointer items-center gap-1.5 text-muted-foreground hover:text-foreground"
                  onClick={() => setRemoved(true)}
                >
                  <span className="size-1.5 rotate-45 bg-error" />
                  {gt`Freehand edits`}
                </button>
              ) : null}
            </div>
            <Timeline history={history} index={index} select={select} />
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {sources.map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={!removed && filter === key}
              disabled={!call.totals[key]}
              onClick={() => {
                setFilter(!removed && filter === key ? null : key);
                setRemoved(false);
              }}
              className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-md bg-muted-foreground/5 px-2 py-1.5 hover:bg-muted-foreground/10 disabled:cursor-default disabled:opacity-50 aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-foreground/50"
            >
              <span className={cn("size-2 shrink-0 rounded-sm", colors[key])} />
              <span className="truncate text-2xs text-muted-foreground">{labels[key]}</span>
              <span dir="ltr" className="ms-auto font-medium">
                {tokensK(call.totals[key] * call.scale, locale)}
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="flex min-h-10 flex-wrap items-center gap-x-3 border-y px-4 [&>button]:min-h-9">
        <button
          type="button"
          aria-pressed={!removed}
          className="h-full cursor-pointer border-b-2 border-transparent text-muted-foreground aria-pressed:border-foreground aria-pressed:text-foreground"
          onClick={() => {
            setRemoved(false);
            setFilter(null);
          }}
        >
          {gt`Messages`}{" "}
          <span className="text-muted-foreground">{removed ? rows.length : visible.length}</span>
        </button>
        <button
          type="button"
          aria-pressed={removed}
          className="flex h-full cursor-pointer items-center gap-1.5 border-b-2 border-transparent text-muted-foreground aria-pressed:border-error aria-pressed:text-foreground"
          onClick={() => setRemoved(true)}
        >
          <ScissorsIcon className="size-3.5" />
          {gt`Removed`} <span>{changes.reduce((sum, c) => sum + c.item.cuts.length, 0)}</span>
        </button>
        {!removed ? (
          <Button
            size="micro"
            variant="ghost-muted"
            className="ms-auto"
            onClick={() => setLargest(!largest)}
          >
            {largest ? (
              <>
                <ArrowDownWideNarrowIcon />
                {gt`Largest`}
              </>
            ) : (
              <>
                <Clock3Icon />
                {gt`Newest`}
              </>
            )}
          </Button>
        ) : null}
      </div>
      <div
        key={`${removed}:${filter}:${removed ? "all" : index}:${largest}`}
        className="h-[clamp(10rem,calc(var(--available-height)-25rem),18rem)] overflow-y-auto overscroll-contain px-2"
      >
        {removed ? (
          changes.length ? (
            changes.map(({ item, i }) => (
              <details
                key={i}
                open={index === i || (index === last && i === changes[0]?.i)}
                className="border-b last:border-none"
              >
                <summary className="cursor-pointer px-2 py-2.5 font-medium">
                  <span className="float-end text-error" dir="ltr">
                    {editDelta(
                      item.cuts.reduce(
                        (sum, cut) => sum + (cut.after?.tokens ?? 0) - cut.before.tokens,
                        0,
                      ),
                      locale,
                    )}
                  </span>
                  {item.change === "estimate"
                    ? gt`After compaction`
                    : gt`Call ${{ number: item.n }}`}{" "}
                  ·{" "}
                  {item.change === "compact" || item.change === "estimate"
                    ? gt`Summarized`
                    : item.change === "edit"
                      ? gt`Edited`
                      : gt`Input changed`}{" "}
                  ({item.cuts.length})
                </summary>
                <div className="mb-1 flex items-center justify-between px-2 text-muted-foreground">
                  <span dir="ltr">
                    {tokensK(calls[i - 1]!.used, locale)} → {tokensK(item.used, locale)}
                  </span>
                  <Button
                    variant="ghost-muted"
                    size="micro"
                    onClick={() => {
                      select(i);
                      setRemoved(false);
                    }}
                  >
                    {gt`Inspect call`}
                    <ChevronRightIcon />
                  </Button>
                </div>
                {item.cuts.map(({ before, after }) => (
                  <Message
                    key={before.id}
                    row={before}
                    label={names[before.kind]}
                    title={title(before)}
                    peak={calls[i - 1]!.used}
                    after={after?.tokens ?? 0}
                  />
                ))}
              </details>
            ))
          ) : (
            <p className="p-6 text-center text-muted-foreground">{gt`No messages were removed between recorded calls.`}</p>
          )
        ) : (
          visible.map((row) => (
            <Message
              key={row.id}
              row={row}
              label={names[row.kind]}
              title={title(row)}
              peak={call.used}
            />
          ))
        )}
      </div>
      <p className="border-t px-4 py-2 text-2xs text-muted-foreground">{gt`Call totals are measured. Message and source sizes are estimates in k tokens.`}</p>
    </div>
  );
}

function Message({
  row,
  label,
  title,
  peak,
  after,
}: {
  row: Entry;
  label: string;
  title: string;
  peak: number;
  after?: number;
}) {
  const locale = useFormattingLocale();
  return (
    <details className="group relative my-0.5 rounded-md hover:bg-muted-foreground/5">
      <summary className="relative flex cursor-pointer list-none items-center gap-2 overflow-hidden rounded-md px-2 py-1.5">
        <span
          className={cn(
            "absolute inset-y-0 start-0 opacity-10",
            after === undefined ? colors[row.source] : "bg-error",
          )}
          style={{ width: `${(100 * row.tokens) / peak}%` }}
        />
        <span className={cn("size-2 shrink-0 rounded-sm", colors[row.source])} />
        <span className="w-9 shrink-0 text-2xs text-muted-foreground" dir="ltr">
          #{row.origin}
        </span>
        <span
          className="min-w-0 grow truncate group-open:whitespace-normal group-open:wrap-anywhere"
          dir="auto"
        >
          {title}
        </span>
        <span dir="ltr" className={cn("shrink-0", after !== undefined && "text-error")}>
          {tokensK(row.tokens, locale)}
          {after !== undefined ? ` → ${tokensK(after, locale)}` : null}
        </span>
      </summary>
      <div className="flex justify-between px-2 pb-2 text-2xs text-muted-foreground">
        <span>{label}</span>
        <span>{((100 * row.tokens) / peak).toFixed(1)}%</span>
      </div>
    </details>
  );
}
