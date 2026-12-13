// Only these counters may cross into the local activity journal. No input values,
// arbitrary labels, DOM paths, URLs, coordinates, or individual key names.
const events = new Set([
  "focus",
  "blur",
  "editing",
  "shortcut",
  "scroll",
  "copy",
  "paste",
  "cut",
  "drop",
  "contextmenu",
  "sidebar",
  "composer",
  "palette",
  "timeline",
  "terminal",
  "dialog",
  "link",
  "button",
  "other",
  "voice",
  "stop",
  "reply",
  "cite",
  "settings",
  "usage",
  "thread",
  "navigation",
]);

// Packaged relaunch calls app.exit(), bypassing before-quit. The main process
// registers this hook only after acquiring the app lock.
export const insightShutdown: { flush?: () => void } = {};

export function insightCounts(enabled: () => boolean) {
  const counts = new Map<string, number>();
  return {
    record(action: unknown) {
      if (typeof action === "string" && events.has(action) && enabled()) {
        counts.set(action, (counts.get(action) ?? 0) + 1);
      }
    },
    flush() {
      if (!counts.size) return;
      const batch = Object.fromEntries(counts);
      counts.clear();
      return batch;
    },
  };
}

export function navigationAction(hash: string, pathname: string) {
  const path = (hash.startsWith("#/") ? hash.slice(1) : pathname).split(/[?#]/)[0] ?? "";
  if (/^\/settings(?:\/|$)/.test(path)) return "settings";
  if (/^\/usage(?:\/|$)/.test(path)) return "usage";
  if (/^\/(?:draft|projects)\//.test(path)) return "navigation";
  return /^\/(?:threads\/|linked\/[^/]+\/)?[^/]+\/[^/]+\/?$/.test(path) ? "thread" : "navigation";
}

const targets = [
  ["reply", '[data-fork-action="reply"]'],
  ["cite", "[data-assistant-cite-action]"],
  ["voice", '[data-fork-action="voice"], button:has(.lucide-mic)'],
  ["stop", '[data-fork-action="stop"]'],
  ["palette", '[data-testid="command-palette"]'],
  ["sidebar", '[data-sidebar-row], [data-slot="sidebar"]'],
  ["composer", '[data-slot="composer-shell"]'],
  ["terminal", ".xterm"],
  ["dialog", '[role="dialog"]'],
  ["link", "a[href]"],
  ["button", 'button, [role="button"]'],
  ["timeline", "[data-assistant-citation-thread]"],
] as const;

export function observeT3Window(send: (action: string) => void) {
  // Count editing and scrolling in active seconds, not characters or wheel ticks.
  const last = new Map<string, number>();
  const pulse = (kind: string) => {
    const second = Math.floor(performance.now() / 1000);
    if (last.get(kind) === second) return;
    last.set(kind, second);
    send(kind);
  };
  for (const kind of ["focus", "blur", "copy", "paste", "cut", "drop", "contextmenu"]) {
    window.addEventListener(
      kind,
      (event) => {
        if (event.isTrusted) send(kind);
      },
      kind !== "focus" && kind !== "blur",
    );
  }
  document.addEventListener(
    "input",
    (event) => {
      if (
        event.isTrusted &&
        event.target instanceof Element &&
        event.target.closest('[data-slot="composer-shell"]')
      )
        pulse("editing");
    },
    true,
  );
  document.addEventListener(
    "wheel",
    (event) => {
      if (event.isTrusted) pulse("scroll");
    },
    { capture: true, passive: true },
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (
        event.isTrusted &&
        !event.repeat &&
        (event.metaKey || event.ctrlKey) &&
        !event.getModifierState("AltGraph") &&
        !["Meta", "Control", "Shift", "Alt"].includes(event.key)
      )
        send("shortcut");
    },
    true,
  );
  document.addEventListener(
    "click",
    (event) => {
      const element = event.target;
      if (event.isTrusted && element instanceof Element)
        send(targets.find(([, selector]) => element.closest(selector))?.[0] ?? "other");
    },
    true,
  );
  window.navigation?.addEventListener("currententrychange", () => {
    send(navigationAction(window.location.hash, window.location.pathname));
  });
}
