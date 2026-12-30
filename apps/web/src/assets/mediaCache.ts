import type { AssetResource } from "@t3tools/contracts/assets";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useEffect, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";

const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_TOTAL_BYTES = 256 * 1024 * 1024;

export interface MediaVersion {
  readonly key: string;
  /** Attachments never change; any other file is known by its revision, or by its URL without one. */
  readonly version: string;
}

export interface CachedMedia extends MediaVersion {
  readonly blob: Blob;
  readonly url: string;
}

/**
 * Bytes of media shown in threads, so returning to a thread does not download them again.
 * Signed URLs change on every mint and audio and video are sent `no-store`, so the HTTP
 * cache cannot do this. Downloads outlive the component that started them.
 */
export function makeMediaCache(limits = { file: MAX_FILE_BYTES, total: MAX_TOTAL_BYTES }) {
  // Oldest use first.
  const entries = new Map<string, CachedMedia>();
  const loading = new Map<string, Promise<CachedMedia | null>>();
  // Renders ask again, so a URL that gave nothing to keep is not requested twice.
  const unusable = new Set<string>();
  // Mounted players still read from their object URL, so it must not be revoked.
  const users = new Map<CachedMedia, number>();

  const release = (entry: CachedMedia) => {
    if (!users.has(entry) && entries.get(entry.key) !== entry) URL.revokeObjectURL(entry.url);
  };

  const store = (entry: CachedMedia) => {
    const replaced = entries.get(entry.key);
    entries.delete(entry.key);
    entries.set(entry.key, entry);
    if (replaced) release(replaced);
    let total = 0;
    for (const { blob } of entries.values()) total += blob.size;
    for (const old of entries.values()) {
      if (total <= limits.total) break;
      if (old === entry || users.has(old)) continue;
      total -= old.blob.size;
      entries.delete(old.key);
      release(old);
    }
  };

  const download = async (media: MediaVersion, url: string): Promise<CachedMedia | null> => {
    const controller = new AbortController();
    // An image that just loaded is read back from the HTTP cache.
    const response = await fetch(url, {
      cache: "force-cache",
      priority: "low",
      signal: controller.signal,
    });
    if (!response.ok || Number(response.headers.get("content-length") ?? 0) > limits.file) {
      controller.abort();
      return null;
    }
    const blob = await response.blob();
    if (blob.size > limits.file) return null;
    const entry = { ...media, blob, url: URL.createObjectURL(blob) };
    store(entry);
    return entry;
  };

  return {
    get(key: string): CachedMedia | null {
      const entry = entries.get(key);
      if (!entry) return null;
      entries.delete(key);
      entries.set(key, entry);
      return entry;
    },
    /** Null when the file is too large or could not be read. */
    load(media: MediaVersion, url: string): Promise<CachedMedia | null> {
      const entry = entries.get(media.key);
      if (entry?.version === media.version) return Promise.resolve(entry);
      if (unusable.has(url)) return Promise.resolve(null);
      const id = JSON.stringify([media.key, media.version]);
      const running = loading.get(id);
      if (running) return running;
      const started = download(media, url)
        .catch(() => null)
        .then((loaded) => {
          if (!loaded) unusable.add(url);
          return loaded;
        })
        .finally(() => loading.delete(id));
      loading.set(id, started);
      return started;
    },
    retain(entry: CachedMedia): () => void {
      users.set(entry, (users.get(entry) ?? 0) + 1);
      return () => {
        const count = (users.get(entry) ?? 1) - 1;
        if (count > 0) users.set(entry, count);
        else {
          users.delete(entry);
          release(entry);
        }
      };
    },
  };
}

const mediaCache = makeMediaCache();

/**
 * `src` is the copy kept from an earlier mount, or else `url`. It does not switch to a copy
 * finished during this mount, which would restart what is on screen.
 */
export function useCachedMedia(
  environmentId: EnvironmentId | null,
  resource: AssetResource | null,
  url: string | null,
  fileRevision?: string,
): { readonly src: string | null; readonly load: () => Promise<Blob | null> } {
  const key =
    environmentId === null || resource === null ? null : JSON.stringify([environmentId, resource]);
  const [kept, setKept] = useState(() => ({ key, entry: key ? mediaCache.get(key) : null }));
  if (kept.key !== key) setKept({ key, entry: key ? mediaCache.get(key) : null });

  const version = resource?._tag === "attachment" ? "" : (fileRevision ?? url);
  const entry =
    kept.key === key && kept.entry && (url === null || kept.entry.version === version)
      ? kept.entry
      : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the object URL for as long as an element reads from it
  useEffect(() => (entry ? mediaCache.retain(entry) : undefined), [entry]);

  const load = useStableCallback(async () => {
    if (entry) return entry.blob;
    // A draft's own blob: or data: URL is already local.
    if (key === null || url === null || version === null || !/^https?:/i.test(url)) return null;
    return (await mediaCache.load({ key, version }, url))?.blob ?? null;
  });
  return { src: entry?.url ?? url, load };
}

/**
 * Lets an image that leaves the page mid-download finish, then reports it loaded. React also
 * detaches refs without removing the node, so wait until the commit has finished.
 */
export function finishDetachedImage(image: HTMLImageElement, onLoaded: () => void) {
  return () => {
    if (image.complete) return;
    queueMicrotask(() => {
      if (!image.isConnected) image.addEventListener("load", onLoaded, { once: true });
    });
  };
}
