import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { finishedLength } from "./talkText";

type VisibleItems = OrchestrationV2ThreadProjection["visibleTurnItems"];

/** Talk's project is the one titled "Talk", on whichever computer has it. */
const TALK_PROJECT_TITLE = "talk";

export function findTalkProject<Project extends { readonly title: string }>(
  projects: ReadonlyArray<Project>,
): Project | null {
  return (
    projects.find((project) => project.title.trim().toLowerCase() === TALK_PROJECT_TITLE) ?? null
  );
}

/** The conversation to go on with: the one the user spoke in last. */
export function latestTalkThread<
  Thread extends {
    readonly archivedAt: string | null;
    readonly latestUserMessageAt: string | null;
    readonly createdAt: string;
  },
>(threads: ReadonlyArray<Thread>): Thread | null {
  const at = (thread: Thread) => thread.latestUserMessageAt ?? thread.createdAt;
  return threads
    .filter((thread) => thread.archivedAt === null)
    .reduce<Thread | null>(
      (latest, thread) => (latest === null || at(thread) > at(latest) ? thread : latest),
      null,
    );
}

/**
 * Finds what a thread's agent has newly said, sentence by sentence as it streams. History is
 * never read: neither what was there at the start nor older pages that load above it.
 */
export class ReplyReader {
  private readonly spoken = new Map<string, number>();
  private primed: boolean;

  /** `fresh`: the thread is new, so even its first message is news. */
  constructor(fresh: boolean) {
    this.primed = fresh;
  }

  read(items: VisibleItems): ReadonlyArray<{ readonly id: string; readonly text: string }> {
    const messages = items.flatMap(({ item }) => (item.type === "assistant_message" ? [item] : []));
    if (!this.primed) {
      this.primed = true;
      for (const message of messages) this.spoken.set(message.messageId, Infinity);
      return [];
    }
    let newest = -1;
    messages.forEach((message, index) => {
      if (this.spoken.has(message.messageId)) newest = index;
    });
    const texts: { id: string; text: string }[] = [];
    messages.forEach((message, index) => {
      const known = this.spoken.get(message.messageId);
      if (known === undefined && index < newest) {
        this.spoken.set(message.messageId, Infinity);
        return;
      }
      const from = known ?? 0;
      const to = finishedLength(message.text, message.streaming);
      if (known === undefined || to > from) this.spoken.set(message.messageId, Math.max(from, to));
      if (to > from) texts.push({ id: message.messageId, text: message.text.slice(from, to) });
    });
    return texts;
  }

  /** The user cut the reply off; its messages stay silent, including text still to come. */
  drop() {
    for (const id of this.spoken.keys()) this.spoken.set(id, Infinity);
  }
}

/**
 * The user's words, then what they heard meanwhile, so "tell it yes" has a target, then the jobs
 * they have going.
 */
export function talkMessage(text: string, notes: ReadonlyArray<string>, jobs = "") {
  const heard =
    notes.length === 0
      ? ""
      : `[Read out to me since my last message:\n${notes.map((note) => `- ${note}`).join("\n")}]`;
  return [text, heard, jobs].filter(Boolean).join("\n\n");
}
