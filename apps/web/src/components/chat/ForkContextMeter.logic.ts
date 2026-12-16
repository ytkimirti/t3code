import * as Schema from "effect/Schema";
import * as Option from "effect/Option";

const kinds = [
  "system",
  "definitions",
  "user",
  "media",
  "assistant",
  "reasoning",
  "call",
  "result",
  "summary",
] as const;
const natural = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const Row = Schema.Struct({
  kind: Schema.Literals(kinds),
  title: Schema.String,
  weight: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100_000_000 })),
  pair: Schema.optional(natural),
});
const Call = Schema.Struct({
  n: natural,
  used: natural,
  keep: natural,
  add: Schema.Array(Schema.Union([natural, Schema.Tuple([natural, natural])])),
  change: Schema.optional(Schema.Literals(["compact", "edit", "estimate"])),
});
const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ rows: Schema.Array(Row), calls: Schema.Array(Call) })),
);
export const sources = ["system", "user", "assistant", "call", "result", "summary"] as const;
export type Source = (typeof sources)[number];
const group = {
  system: "system",
  definitions: "system",
  user: "user",
  media: "user",
  assistant: "assistant",
  reasoning: "assistant",
  call: "call",
  result: "result",
  summary: "summary",
} as const;
export type Entry = typeof Row.Type & {
  id: number;
  origin: number;
  source: Source;
  tokens: number;
};
export type Cut = { before: Entry; after: Entry | undefined };
type Snapshot = Omit<typeof Call.Type, "add"> & {
  add: number[];
  totals: Record<Source, number>;
  cuts: Cut[];
  scale: number;
};
export type History = { calls: Snapshot[]; entries: Entry[] };

// The trace uses prefix deltas. Keep that representation even for long sessions;
// only the inspected call needs a full list of rows.
export function readContext(text: string): History | null {
  const data = Option.getOrNull(decode(text));
  if (!data || !data.calls.length) return null;
  const calls: Snapshot[] = [];
  const entries: Entry[] = data.rows.map((row, id) => ({
    ...row,
    id,
    source: group[row.kind],
    origin: -1,
    tokens: row.weight,
  }));
  const current: Entry[] = [];
  const totals: Record<Source, number> = {
    system: 0,
    user: 0,
    assistant: 0,
    call: 0,
    result: 0,
    summary: 0,
  };
  for (const call of data.calls) {
    if (call.keep > current.length || !call.used) return null;
    const previous = calls.at(-1);
    const removed = current.splice(call.keep);
    const added: Entry[] = [];
    for (const row of removed) totals[row.source] -= row.weight;
    const ids: number[] = [];
    for (const part of call.add) {
      if (typeof part === "number") ids.push(part);
      else {
        const [from, count] = part;
        if (
          from < call.keep ||
          from + count > call.keep + removed.length ||
          ids.length + count > entries.length
        )
          return null;
        for (let i = 0; i < count; i++) ids.push(removed[from - call.keep + i]!.id);
      }
    }
    for (const id of ids) {
      const row = entries[id];
      if (!row) return null;
      if (row.origin === -1) row.origin = call.n;
      current.push(row);
      added.push(row);
      totals[row.source] += row.weight;
    }
    const weight = sources.reduce((sum, key) => sum + totals[key], 0);
    if (!weight) return null;
    const scale = call.used / weight;
    const cuts: Cut[] = [];
    if (previous && removed.length) {
      // An edit can replace one result in the middle and re-append the entire
      // unchanged suffix. Count occurrences, not just distinct message hashes.
      const counts = new Map<number, number>();
      const results = new Map<number, Entry>();
      for (const row of added) {
        counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
        if (row.kind === "result" && row.pair !== undefined) results.set(row.pair, row);
      }
      for (const row of removed) {
        const count = counts.get(row.id) ?? 0;
        if (count) {
          counts.set(row.id, count - 1);
          continue;
        }
        const replacement =
          row.kind === "result" && row.pair !== undefined ? results.get(row.pair) : undefined;
        cuts.push({
          before: { ...row, tokens: row.weight * previous.scale },
          after: replacement ? { ...replacement, tokens: replacement.weight * scale } : undefined,
        });
      }
    }
    calls.push({ ...call, add: ids, scale, cuts, totals: { ...totals } });
  }
  return { calls, entries };
}

export function rowsAt(history: History, index: number) {
  const ids: number[] = [];
  for (const call of history.calls.slice(0, index + 1)) {
    ids.length = call.keep;
    for (const id of call.add) ids.push(id);
  }
  const scale = history.calls[index]!.scale;
  return ids.map((id) => {
    const row = history.entries[id]!;
    return { ...row, tokens: row.weight * scale };
  });
}

export function tokensK(value: number, locale: string | undefined) {
  return `${(value / 1000).toLocaleString(locale, { maximumFractionDigits: value < 1000 ? 3 : 1 })}k`;
}
