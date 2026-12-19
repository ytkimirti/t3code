import {
  NAVIGATION_ENTRY_LABELS as sharedLabels,
  OPTIONAL_NAVIGATION_ENTRIES as sharedEntries,
} from "@t3tools/client-runtime/navigation-entries";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";
import { useLocalStorage } from "./useLocalStorage";

export const OPTIONAL_NAVIGATION_ENTRIES = [...sharedEntries, "scheduledTasks"] as const;

export const NAVIGATION_ENTRY_LABELS = { ...sharedLabels, scheduledTasks: msg("Scheduled tasks") };

const HiddenNavigationEntries = Schema.Array(Schema.Literals(OPTIONAL_NAVIGATION_ENTRIES));
const DEFAULT_HIDDEN_ENTRIES: typeof HiddenNavigationEntries.Type = [];

export function useHiddenNavigationEntries() {
  return useLocalStorage(
    "t3code.hiddenNavigationEntries",
    DEFAULT_HIDDEN_ENTRIES,
    HiddenNavigationEntries,
  );
}
