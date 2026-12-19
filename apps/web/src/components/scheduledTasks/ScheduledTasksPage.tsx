import { isElectron } from "~/env";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { AsyncResult } from "effect/reactivity";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScheduledTask, ScheduledTaskId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT, useLocale, useMessages } from "gt-react";
import {
  CalendarClockIcon,
  CheckCircle2Icon,
  CircleDashedIcon,
  CirclePauseIcon,
  CircleXIcon,
  Clock3Icon,
  HistoryIcon,
  ListIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { useProjects } from "~/state/entities";
import { environmentAtomList, environmentIdsKey } from "~/state/environmentAtomList";
import { formatEnvironmentQueryError } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { buildThreadRouteParams } from "~/threadRoutes";
import {
  formatElapsedDurationLabel,
  formatFullTimestamp,
  formatShortTimestamp,
} from "~/timestampFormat";
import { SettingsScopeProvider, useSettingsScope } from "../settings/SettingsScopeContext";
import {
  ScheduledTaskControls,
  ScheduledTaskEditorDialog,
  ScheduledTaskTemplates,
} from "../settings/ScheduledTasksSettings";
import {
  type DraftState,
  scheduleLabel,
  scheduledRelativeLabel,
} from "../settings/scheduledTasksSettings.logic";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { SidebarInset } from "../ui/sidebar";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { grouped, dayStart, runTone, workspaceRuns, type Run } from "./runHistory";

const workspaceTasks = environmentAtomList("web-scheduled-task-workspace", (environmentId) =>
  serverEnvironment.scheduledTasksLive({ environmentId, input: { includeRecentRuns: true } }),
);

const tones = {
  success: "bg-success",
  error: "bg-destructive",
  warning: "bg-warning",
  info: "bg-info",
  secondary: "bg-muted-foreground/60",
};
function Activity({
  runs,
  title,
  days,
  open,
}: {
  runs: readonly Run[];
  title: string;
  days: readonly number[];
  open: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const dateFormat = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const byDay = grouped(runs, (r) => dayStart(Date.parse(r.sentAt)));
  return (
    <button
      type="button"
      onClick={open}
      aria-label={`${title} · ${gt`History`} · ${runs.length}`}
      className="flex shrink-0 cursor-pointer items-center gap-1 rounded-md py-2 hover:bg-muted focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-ring"
    >
      {days.map((day) => {
        const group = byDay.get(day) ?? [];
        const failures = group.filter((r) => r.status === "failed").length;
        const tone = failures ? "error" : group[0] ? runTone(group[0].status) : null;
        return (
          <SharedTooltipTrigger
            key={day}
            label={[
              dateFormat.format(day),
              `${gt`Runs`}: ${group.length}`,
              failures ? `${gt`Failed`}: ${failures}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            render={
              <span
                className={cn(
                  "size-3 rounded-sm",
                  tone ? tones[tone] : "bg-foreground/9",
                  tone === "success" && "opacity-75",
                )}
              />
            }
          />
        );
      })}
    </button>
  );
}

function Week({
  days,
  byDay,
  activeDay,
  selectDay,
}: {
  days: readonly number[];
  byDay: ReadonlyMap<number, readonly { run: Run }[]>;
  activeDay: number | null;
  selectDay: (day: number | null) => void;
}) {
  const locale = useLocale();
  const gt = useGT();
  const dateFormat = new Intl.DateTimeFormat(locale, { weekday: "short" });
  return (
    <div className="mt-2 grid grid-cols-7 gap-1 px-1 @lg:gap-2 @lg:px-2">
      {days.map((day) => {
        const rows = byDay.get(day) ?? [];
        const counts = grouped(rows, (r) => runTone(r.run.status));
        const failed = counts.get("error")?.length ?? 0;
        return (
          <button
            key={day}
            type="button"
            aria-pressed={day === activeDay}
            disabled={!rows.length && activeDay !== day}
            onClick={() => selectDay(day === activeDay ? null : day)}
            aria-label={[
              dateFormat.format(day),
              `${gt`Runs`}: ${rows.length}`,
              `${gt`Failed`}: ${failed}`,
            ].join(" · ")}
            className="flex min-w-0 cursor-pointer flex-col gap-2 rounded-lg p-1.5 text-xs hover:bg-accent focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60 aria-pressed:bg-accent"
          >
            <span className="flex w-full flex-col items-center justify-between gap-1 @lg:flex-row">
              <span className="truncate text-muted-foreground">{dateFormat.format(day)}</span>
              <span className="font-medium tabular-nums">{rows.length}</span>
            </span>
            <span className="flex h-1.5 w-full gap-px overflow-hidden rounded-sm bg-foreground/8">
              {[...counts]
                .sort(([a], [b]) => b.localeCompare(a))
                .map(([tone, group]) => (
                  <span
                    key={tone}
                    className={cn("min-w-1", tones[tone], tone === "success" && "opacity-75")}
                    style={{ flex: group.length }}
                  />
                ))}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function RunRow({
  run,
  title,
  context,
  environmentId,
}: {
  run: Run;
  title: string;
  context: string;
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const m = useMessages();
  const time = useClientSettings((s) => s.timestampFormat);
  const tone = runTone(run.status);
  const Icon =
    tone === "success" ? CheckCircle2Icon : tone === "error" ? CircleXIcon : CircleDashedIcon;
  const status = {
    failed: gt`Failed`,
    completed: gt`Completed`,
    succeeded: gt`Succeeded`,
    cancelled: gt`Cancelled`,
    interrupted: gt`Interrupted`,
    queued: gt`Queued`,
    waiting: gt`Waiting`,
    preparing: gt`Preparing`,
    starting: gt`Starting`,
    rolled_back: gt`Rolled back`,
    running: gt`Running`,
    never: gt`Never run`,
  }[run.status];
  const duration = run.completedAt
    ? formatElapsedDurationLabel(run.sentAt, Date.parse(run.completedAt), m)
    : null;
  const content = (
    <>
      <Icon
        className={cn(
          "size-4 shrink-0",
          tone === "success"
            ? "text-success-foreground"
            : tone === "error"
              ? "text-destructive"
              : "text-muted-foreground",
        )}
      />
      <div className="min-w-0 flex-1">
        <div dir="auto" className="line-clamp-2 text-sm font-medium @lg:truncate @lg:block">
          {title}
        </div>
        <div className="truncate text-xs text-muted-foreground">
          <span className="@lg:hidden">
            {status}
            {duration ? ` · ${duration}` : ""} ·{" "}
          </span>
          {[context, run.threadTitle !== title ? run.threadTitle : ""].filter(Boolean).join(" · ")}
        </div>
      </div>
      <span className="hidden @lg:contents">
        <Badge variant={tone}>{status}</Badge>
      </span>
      <span className="hidden w-20 text-end text-xs tabular-nums text-muted-foreground @xl:flex @xl:justify-end">
        {duration}
      </span>
      <SharedTooltipTrigger
        label={formatFullTimestamp(run.sentAt, time)}
        render={
          <time
            className="w-16 shrink-0 text-end text-xs tabular-nums text-muted-foreground @lg:w-20"
            dateTime={run.sentAt}
          />
        }
      >
        {formatShortTimestamp(run.sentAt, time)}
      </SharedTooltipTrigger>
    </>
  );
  const style = "flex min-h-14 items-center gap-3 rounded-lg px-3 py-2";
  return run.threadId ? (
    <Link
      className={cn(style, "hover:bg-accent/70 focus-visible:bg-accent")}
      to="/$environmentId/$threadId"
      params={buildThreadRouteParams(scopeThreadRef(environmentId, run.threadId))}
    >
      {content}
    </Link>
  ) : (
    <div className={style}>{content}</div>
  );
}

export function ScheduledTasksPage() {
  return (
    <SettingsScopeProvider search={{}} onChange={() => undefined}>
      <TaskWorkspace />
    </SettingsScopeProvider>
  );
}

function TaskWorkspace() {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const time = useClientSettings((s) => s.timestampFormat);
  const { environments, connectedEnvironments } = useSettingsScope();
  const projects = useProjects();
  const now = Date.parse(`${useNowMinute()}Z`);
  const days = Array.from({ length: 7 }, (_, i) => dayStart(now, i - 6));
  const [query, setQuery] = useState("");
  const [history, setHistory] = useState(false);
  const [selectedDay, selectDay] = useState<number | null>(null);
  const [filter, setFilter] = useState<{
    environmentId: EnvironmentId;
    taskId: ScheduledTaskId;
    title: string;
  } | null>(null);
  const [editor, setEditor] = useState<{
    environmentId: EnvironmentId;
    task: ScheduledTask | null;
    template?: Partial<DraftState>;
  } | null>(null);
  const data = useAtomValue(
    workspaceTasks(environmentIdsKey(connectedEnvironments.map((e) => e.environmentId))),
  );
  const first = connectedEnvironments[0];
  const search = query.trim().toLocaleLowerCase();
  const snapshots = connectedEnvironments.flatMap((env, index) => {
    const result = data[index];
    const snapshot = result && AsyncResult.getOrElse(result, () => null);
    if (!snapshot) return [];
    const runs = workspaceRuns(snapshot, dayStart(now, -6));
    const scope = (id: string) =>
      [
        environments.length > 1 ? env.label : "",
        projects.find((p) => p.environmentId === env.environmentId && p.id === id)?.title,
      ]
        .filter(Boolean)
        .join(" / ");
    return [{ environmentId: env.environmentId, snapshot, runs, scope }];
  });
  const tasks = snapshots
    .flatMap(({ environmentId, snapshot, runs, scope }) => {
      const byTask = grouped(runs, (r) => r.taskId);
      return snapshot.tasks.map((task) => ({
        environmentId,
        task,
        context: scope(task.projectId),
        zone: snapshot.timeZone,
        runs: byTask.get(task.id) ?? [],
      }));
    })
    .sort(
      (a, b) =>
        Number(b.task.enabled) - Number(a.task.enabled) ||
        (a.task.nextRunAt ?? "~").localeCompare(b.task.nextRunAt ?? "~"),
    );
  const matches = (...parts: string[]) => parts.some((s) => s.toLocaleLowerCase().includes(search));
  const visible = tasks.filter(({ task, context }) => matches(task.title, task.prompt, context));
  const runs = snapshots
    .flatMap(({ environmentId, snapshot, runs, scope }) => {
      const titles = new Map(snapshot.tasks.map((t) => [t.id, t.title]));
      return runs.map((run) => ({
        run,
        environmentId,
        context: scope(run.projectId),
        title: titles.get(run.taskId) ?? run.threadTitle,
      }));
    })
    .sort((a, b) => Date.parse(b.run.sentAt) - Date.parse(a.run.sentAt));
  const byDay = grouped(
    runs.filter(
      ({ run, title, context, environmentId }) =>
        (!filter || (filter.environmentId === environmentId && filter.taskId === run.taskId)) &&
        matches(title, context, run.threadTitle),
    ),
    (row) => dayStart(Date.parse(row.run.sentAt)),
  );
  const activeDay = selectedDay !== null && days.includes(selectedDay) ? selectedDay : null;
  const loading = data.some((q) => q._tag === "Initial");
  const partial = snapshots.some((s) => s.snapshot.recentRuns === undefined);
  const period = gt`Last 7 days`;
  const dateFormat = new Intl.DateTimeFormat(locale, {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
  const label = gt`Scheduled tasks`;
  return (
    <SidebarInset
      {...workspaceAreaProps("scheduled-tasks", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="@container flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader
          electron={isElectron}
          reserveNativeControls
          className="relative bg-background"
        >
          <WorkspaceBreadcrumb ariaLabel={label}>
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">{label}</h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        </WorkspacePageHeader>
        <div
          className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto"
          key={history ? "history" : "tasks"}
        >
          <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <InputGroup className="min-w-0 basis-full @lg:min-w-36 @lg:basis-0 @lg:flex-1 **:[input]:h-9 sm:**:[input]:h-8">
                <InputGroupAddon>
                  <SearchIcon className="size-4" />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  value={query}
                  onChange={(e) => {
                    selectDay(null);
                    setQuery(e.currentTarget.value);
                  }}
                  placeholder={gt`Search`}
                  aria-label={gt`Search`}
                />
              </InputGroup>
              <ToggleGroup
                variant="segmented"
                size="segmented"
                aria-label={label}
                value={[history ? "runs" : "tasks"]}
                onValueChange={(v) => {
                  if (v[0]) {
                    selectDay(null);
                    setHistory(v[0] === "runs");
                    setFilter(null);
                  }
                }}
              >
                <Toggle value="tasks">
                  <ListIcon />
                  {gt`Tasks`}{" "}
                  <span className="tabular-nums text-muted-foreground">{tasks.length}</span>
                </Toggle>
                <Toggle value="runs">
                  <HistoryIcon />
                  {gt`Runs`}{" "}
                  <span className="tabular-nums text-muted-foreground">
                    {runs.length}
                    {snapshots.some((s) => s.snapshot.moreRuns) ? "+" : ""}
                  </span>
                </Toggle>
              </ToggleGroup>
              <Button
                size="sm"
                disabled={!first}
                onClick={() =>
                  first && setEditor({ environmentId: first.environmentId, task: null })
                }
              >
                <PlusIcon />
                {gt`New task`}
              </Button>
            </div>
            <div className="min-w-0">
              {partial && !history ? (
                <p className="px-3 text-xs text-muted-foreground">{gt`Latest run per task`}</p>
              ) : null}
              {environments.map((env) => {
                const result =
                  data[
                    connectedEnvironments.findIndex((e) => e.environmentId === env.environmentId)
                  ];
                const error = result?._tag === "Failure" ? result.cause : null;
                return !result || error ? (
                  <p key={env.environmentId} className="p-3 text-sm text-muted-foreground">
                    {error
                      ? formatEnvironmentQueryError(error, m)
                      : gt`Reconnect ${{ label: env.label }} to view its scheduled tasks.`}
                  </p>
                ) : null;
              })}
              {loading ? (
                <div className="p-5 text-center text-sm text-muted-foreground">{gt`Loading…`}</div>
              ) : null}
              {history ? (
                <>
                  <div className="flex items-center gap-3 px-3 pt-3 text-xs text-muted-foreground">
                    <span>{partial ? gt`Latest run per task` : period}</span>
                    {filter ? (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          selectDay(null);
                          setFilter(null);
                        }}
                      >
                        <span className="max-w-40 truncate">{filter.title}</span>
                        <XIcon />
                      </Button>
                    ) : null}
                    {snapshots.some((s) => s.snapshot.moreRuns)
                      ? gt`Showing the latest 500 runs per environment.`
                      : null}
                  </div>
                  {!partial && byDay.size > 0 ? (
                    <Week days={days} byDay={byDay} activeDay={activeDay} selectDay={selectDay} />
                  ) : null}
                  {[...byDay]
                    .filter(([day]) => activeDay === null || partial || activeDay === day)
                    .map(([day, group]) => (
                      <section key={day}>
                        <h2 className="flex items-center gap-2 px-3 pt-5 pb-2 text-xs font-medium text-muted-foreground">
                          {dateFormat.format(day)}
                          <span className="text-muted-foreground/70">{group.length}</span>
                        </h2>
                        {group.map((row) => (
                          <RunRow
                            key={`${row.environmentId}:${row.run.taskId}:${row.run.sentAt}`}
                            {...row}
                          />
                        ))}
                      </section>
                    ))}
                  {!loading && snapshots.length > 0 && !byDay.size ? (
                    <p className="py-16 text-center text-sm text-muted-foreground">
                      {search ? gt`No results found` : gt`No runs yet`}
                    </p>
                  ) : null}
                </>
              ) : visible.length ? (
                <>
                  <div className="hidden items-center gap-4 px-3 pt-4 pb-2 text-xs font-medium text-muted-foreground @2xl:flex">
                    <span className="flex-1">{gt`Task`}</span>
                    <span className="w-32">{gt`Next run`}</span>
                    <span className="w-27 text-center">{period}</span>
                    <div className="w-16" />
                  </div>
                  {visible.map(({ environmentId, task, context, zone, runs: taskRuns }) => {
                    const next =
                      task.blockedByPolicy ??
                      (!task.enabled
                        ? gt`Paused`
                        : task.schedule.type === "webhook"
                          ? gt`Listening`
                          : scheduledRelativeLabel(task.nextRunAt, now, m));
                    const duration = task.schedule.type === "interval" ? task.schedule.everyMs : 0;
                    const interval =
                      duration > 0
                        ? (
                            [
                              ["week", 604800000],
                              ["day", 86400000],
                              ["hour", 3600000],
                            ] as const
                          ).find(([, unit]) => duration % unit === 0)
                        : null;
                    const schedule = interval
                      ? gt`Every ${{ interval: new Intl.NumberFormat(locale, { style: "unit", unit: interval[0], unitDisplay: "long" }).format(duration / interval[1]) }}`
                      : scheduleLabel(task.schedule, time, zone, task.nextRunAt, m, locale);
                    const Icon = !task.enabled
                      ? CirclePauseIcon
                      : task.schedule.type === "interval"
                        ? Clock3Icon
                        : CalendarClockIcon;
                    return (
                      <div
                        key={`${environmentId}:${task.id}`}
                        className="flex items-center gap-2 rounded-lg px-2 hover:bg-accent/60 focus-within:bg-accent/60 @lg:gap-4 @lg:px-3"
                      >
                        <button
                          type="button"
                          onClick={() => setEditor({ environmentId, task })}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md py-3 text-start focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <Icon className="size-4 shrink-0 text-muted-foreground" />
                          <div className="min-w-0 flex-1">
                            <div
                              className="line-clamp-2 text-sm font-medium @lg:truncate @lg:block"
                              dir="auto"
                            >
                              {task.title}
                            </div>
                            <div className="mt-0.5 text-xs text-muted-foreground @lg:truncate">
                              <span className="hidden @lg:inline">
                                {context ? `${context} · ` : ""}
                              </span>
                              {schedule}
                              <span className="@2xl:hidden"> · {next}</span>
                            </div>
                            {task.lastRunError ? (
                              <SharedTooltipTrigger
                                label={task.lastRunError}
                                render={<div className="mt-1 truncate text-xs text-destructive" />}
                              >
                                {task.lastRunError}
                              </SharedTooltipTrigger>
                            ) : null}
                          </div>
                          <SharedTooltipTrigger
                            render={
                              <span className="hidden w-32 truncate text-xs text-muted-foreground @2xl:block" />
                            }
                            label={
                              task.nextRunAt ? formatFullTimestamp(task.nextRunAt, time) : next
                            }
                          >
                            {next}
                          </SharedTooltipTrigger>
                        </button>
                        <div className="hidden w-27 justify-center @lg:flex">
                          <Activity
                            title={task.title}
                            runs={taskRuns}
                            days={days}
                            open={() => {
                              setFilter({ environmentId, taskId: task.id, title: task.title });
                              selectDay(null);
                              setHistory(true);
                              setQuery("");
                            }}
                          />
                        </div>
                        <ScheduledTaskControls
                          task={task}
                          environmentId={environmentId}
                          onEdit={() => setEditor({ environmentId, task })}
                        />
                      </div>
                    );
                  })}
                </>
              ) : !loading && first && snapshots.length ? (
                search ? (
                  <p className="py-16 text-center text-sm text-muted-foreground">{gt`No results found`}</p>
                ) : (
                  <div className="mx-auto max-w-3xl space-y-6 p-6">
                    <div className="flex flex-col items-center gap-2 py-6">
                      <CalendarClockIcon className="size-6 text-muted-foreground" />
                      <h2 className="font-medium">{gt`No scheduled tasks yet`}</h2>
                    </div>
                    <ScheduledTaskTemplates
                      onUseTemplate={(template) =>
                        setEditor({ environmentId: first.environmentId, task: null, template })
                      }
                    />
                  </div>
                )
              ) : null}
            </div>
          </WorkspacePageContainer>
        </div>
      </div>
      {editor ? (
        <ScheduledTaskEditorDialog
          initialEnvironmentId={editor.environmentId}
          task={editor.task}
          template={editor.template}
          onClose={() => setEditor(null)}
        />
      ) : null}
    </SidebarInset>
  );
}
