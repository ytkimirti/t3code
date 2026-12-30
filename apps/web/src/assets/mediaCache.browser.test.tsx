import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { AssetResource } from "@t3tools/contracts/assets";
import { expect, it, vi } from "vite-plus/test";

import { act, render, type Screen } from "../../test/render";
import { ChatMarkdownImage } from "../components/chat/ChatMarkdownMedia";
import { makeMediaCache, useCachedMedia } from "./mediaCache";

const environmentId = EnvironmentId.make("media-cache-test");
const png = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (char) => char.charCodeAt(0),
);

const respond = (bytes: Uint8Array<ArrayBuffer> = png) =>
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(bytes));

const attachment = (attachmentId: string): AssetResource => ({ _tag: "attachment", attachmentId });

function Image(props: { resource: AssetResource; url: string | null; revision?: string }) {
  const media = useCachedMedia(environmentId, props.resource, props.url, props.revision);
  return (
    <ChatMarkdownImage
      src={media.src}
      onLoaded={media.load}
      alt="shot"
      copyMarkdown={undefined}
      standalone
      actionsSource={{ kind: "image", name: "shot", src: props.url }}
    />
  );
}

const image = (screen: Screen) => screen.container.querySelector("img");
const fireLoad = (img: HTMLImageElement) =>
  act(async () => {
    img.dispatchEvent(new Event("load"));
  });

it("shows a loaded image at once on return, even before or under a new signed URL", async () => {
  using fetched = respond();
  const resource = attachment("returning");
  await using first = await render(<Image resource={resource} url="https://t3.test/a/1.png" />);
  await fireLoad(image(first)!);
  await vi.waitFor(() => expect(fetched).toHaveBeenCalledOnce());
  await first.unmount();

  for (const url of [null, "https://t3.test/b/1.png"]) {
    await using again = await render(<Image resource={resource} url={url} />);
    expect(image(again)!.src).toMatch(/^blob:/);
    expect(again.container.querySelector('[role="status"]')).toBeNull();
    await vi.waitFor(() => expect(image(again)!.naturalWidth).toBe(1));
  }
  expect(fetched).toHaveBeenCalledOnce();
});

it("lets an image finish after its thread closes and keeps it", async () => {
  using fetched = respond();
  const resource = attachment("leaving");
  const url = `${location.origin}/__test-pending/leaving.png`;
  await using first = await render(<Image resource={resource} url={url} />);
  const img = image(first)!;
  await first.unmount();
  expect(img.src).toBe(url);
  await fireLoad(img);
  await vi.waitFor(() => expect(fetched).toHaveBeenCalledOnce());

  await using again = await render(<Image resource={resource} url={url} />);
  expect(image(again)!.src).toMatch(/^blob:/);
});

it("loads a workspace file again once its revision changes", async () => {
  using fetched = respond();
  const resource: AssetResource = {
    _tag: "media-file",
    threadId: ThreadId.make("thread"),
    path: "/tmp/shot.png",
  };
  await using first = await render(
    <Image resource={resource} url="https://t3.test/a/2.png" revision="one" />,
  );
  await fireLoad(image(first)!);
  await vi.waitFor(() => expect(fetched).toHaveBeenCalledOnce());
  await first.unmount();

  await using same = await render(
    <Image resource={resource} url="https://t3.test/b/2.png" revision="one" />,
  );
  expect(image(same)!.src).toMatch(/^blob:/);
  await same.rerender(<Image resource={resource} url="https://t3.test/c/2.png" revision="two" />);
  expect(image(same)!.src).toBe("https://t3.test/c/2.png");
});

it("drops the oldest unused media past the limit, never media in use or too large", async () => {
  using _fetched = respond(new Uint8Array(4));
  using revoke = vi.spyOn(URL, "revokeObjectURL");
  const cache = makeMediaCache({ file: 4, total: 8 });
  const load = (key: string) => cache.load({ key, version: "" }, `https://t3.test/${key}`);
  const used = (await load("used"))!;
  const release = cache.retain(used);
  const idle = (await load("idle"))!;
  await load("new");
  expect(cache.get("idle")).toBeNull();
  expect(revoke.mock.calls).toEqual([[idle.url]]);
  expect(cache.get("used")).toBe(used);
  release();
  expect(revoke).toHaveBeenCalledOnce();

  using large = respond(new Uint8Array(5));
  large.mockClear();
  expect(await load("large")).toBeNull();
  expect(await load("large")).toBeNull();
  expect(large).toHaveBeenCalledOnce();
});
