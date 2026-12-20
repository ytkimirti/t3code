import { useGT } from "gt-react";
import { PlusIcon, SearchIcon } from "lucide-react";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

function ViewLabel({ label, count }: { label: string; count: number | string }) {
  return (
    <span className="inline-flex items-center gap-1 @max-sm:text-sm @sm:gap-1.5 @sm:ps-1.5 @sm:pe-1">
      {label}
      <span className="min-w-4.5 rounded-full bg-foreground/7 px-1.5 text-center text-xs leading-4.5 tabular-nums text-muted-foreground">
        {count}
      </span>
    </span>
  );
}

export function ScheduledTasksToolbar({
  history,
  taskCount,
  runCount,
  query,
  onViewChange,
  onQueryChange,
  onCreate,
}: {
  history: boolean;
  taskCount: number;
  runCount: string;
  query: string;
  onViewChange: (history: boolean) => void;
  onQueryChange: (query: string) => void;
  onCreate: (() => void) | undefined;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <ToggleGroup
        size="sm"
        aria-label={gt`Scheduled tasks`}
        value={[history ? "runs" : "tasks"]}
        onValueChange={([view]) => {
          if (view) onViewChange(view === "runs");
        }}
      >
        <Toggle value="tasks">
          <ViewLabel label={gt`Tasks`} count={taskCount} />
        </Toggle>
        <Toggle value="runs">
          <ViewLabel label={gt`Runs`} count={runCount} />
        </Toggle>
      </ToggleGroup>
      <InputGroup className="order-last min-w-0 basis-full @lg:order-none @lg:ms-auto @lg:max-w-64 @lg:basis-0 @lg:flex-1">
        <InputGroupAddon>
          <SearchIcon className="size-4" />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          value={query}
          onChange={(e) => onQueryChange(e.currentTarget.value)}
          placeholder={gt`Search`}
          aria-label={gt`Search`}
        />
      </InputGroup>
      <Button disabled={!onCreate} onClick={onCreate}>
        <PlusIcon />
        {gt`New task`}
      </Button>
    </div>
  );
}
