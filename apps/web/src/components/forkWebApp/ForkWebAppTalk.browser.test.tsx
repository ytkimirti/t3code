import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { ForkWebAppTalk } from "./ForkWebAppTalk";

it("lets only one of the two conversations run", async () => {
  const origin = "https://app.invalid";
  const { port1: framed } = new MessageChannel();
  const post = vi.spyOn(framed, "postMessage").mockImplementation(() => {});
  const onFramedTalk = vi.fn();
  const element = (talking: boolean) => (
    <ForkWebAppTalk
      frameRef={{ current: { contentWindow: framed as unknown as Window } }}
      onFramedTalk={onFramedTalk}
      origin={origin}
      talking={talking}
    />
  );
  await using screen = await render(element(false));
  const hear = (from: string, on: boolean) =>
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: from,
        source: framed,
        data: { type: "t3-web-app:talk", on },
      }),
    );
  hear(origin, false);
  hear("https://other.invalid", true);
  expect(onFramedTalk).not.toHaveBeenCalled();
  hear(origin, true);
  expect(onFramedTalk).toHaveBeenCalledOnce();

  expect(post).not.toHaveBeenCalled();
  await screen.rerender(element(true));
  expect(post).toHaveBeenCalledExactlyOnceWith({ type: "t3-web-app:talk", on: true }, origin);
});
