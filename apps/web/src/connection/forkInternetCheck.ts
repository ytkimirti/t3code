import {
  type ConnectionAttemptError,
  type ConnectionCatalogEntry,
  connectionRoutes,
  connectionRouteKind,
} from "@t3tools/client-runtime/connection";

export function requiresNetwork(entry: ConnectionCatalogEntry) {
  return connectionRoutes(entry).every((route) => connectionRouteKind(route) !== "loopback");
}

// Setup, credential renewal and an actual socket can all time out. Only name
// a failed hop when the connection runtime identified it, not from the saved route.
export function internetCheckMode(failure: ConnectionAttemptError | null) {
  if (!failure) return "internet";
  if (failure.failureCause || failure.httpStatus !== undefined || failure.hop === "device") {
    return null;
  }
  switch (failure.reason) {
    case "network":
    case "transport":
    case "timeout":
    case "relay-unavailable":
      return failure.hop ?? "internet";
    case "endpoint-unavailable":
    case "remote-unavailable":
      return failure.hop === undefined ? "internet" : null;
    default:
      return null;
  }
}

// A response from either independent HTTPS origin proves reachability, even though
// no-cors hides its status. A failed check can also mean the probes were blocked.
const endpoints = [
  "https://cp.cloudflare.com/generate_204",
  "https://www.gstatic.com/generate_204",
];

export function createInternetCheck() {
  const listeners = new Set<() => void>();
  let status: "checking" | "reachable" | "failed" = "checking";
  let active: AbortController | undefined;
  let next: ReturnType<typeof setTimeout> | undefined;

  async function check() {
    if (typeof AbortController === "undefined") {
      status = "failed";
      return;
    }
    const controller = new AbortController();
    active = controller;
    const timeout = setTimeout(() => controller.abort(), 3_000);
    const reachable = await Promise.any(
      endpoints.map(async (url) =>
        fetch(url, {
          method: "HEAD",
          mode: "no-cors",
          credentials: "omit",
          cache: "no-store",
          referrerPolicy: "no-referrer",
          redirect: "follow",
          signal: controller.signal,
        }),
      ),
    ).then(
      () => true,
      () => false,
    );
    clearTimeout(timeout);
    controller.abort();
    if (active !== controller) return;
    status = reachable ? "reachable" : "failed";
    next = setTimeout(check, 10_000);
    for (const listener of listeners) listener();
  }

  return {
    getSnapshot: () => status,
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (listeners.size === 1) void check();
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        active?.abort();
        active = undefined;
        clearTimeout(next);
        status = "checking";
      };
    },
  };
}
