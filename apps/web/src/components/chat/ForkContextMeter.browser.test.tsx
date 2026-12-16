import "~/index.css";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { Popover, PopoverTrigger, PopoverPopup } from "../ui/popover";
import { ContextDetails } from "./ForkContextMeter";

it("explores a past call, keeping the source filter across a live file refresh, and shows shortened results", async () => {
  const rows = [
    { kind: "user", title: "Explain this", weight: 1000 },
    { kind: "result", title: "Inspect source files", weight: 4000, pair: 1 },
    { kind: "result", title: "Inspect source files", weight: 1000, pair: 1 },
  ];
  const calls = [
    { n: 1, used: 5000, keep: 0, add: [0, 1] },
    { n: 2, used: 2000, keep: 1, add: [2], change: "edit" },
  ];
  const meter = (used: number, pending = false) => (
    <Popover>
      <PopoverTrigger>Freehand context</PopoverTrigger>
      <PopoverPopup padding="none">
        <ContextDetails
          contents={pending ? undefined : JSON.stringify({ rows, calls })}
          pending={pending}
          used={used}
          limit={258400}
          fallback={null}
        />
      </PopoverPopup>
    </Popover>
  );
  await using screen = await render(meter(2000));
  await screen.getByRole("button", { name: /Freehand context/ }).click();
  const popup = page.getByRole("dialog");
  await popup.getByRole("button", { name: "Previous call" }).click();
  await popup.getByRole("button", { name: /Tool results/ }).click();
  await screen.rerender(meter(3000));
  await screen.rerender(meter(3000, true));
  await expect.element(popup.getByText("Call 1", { exact: true })).toBeVisible();
  calls.push({ n: 3, used: 3000, keep: 2, add: [] });
  await screen.rerender(meter(3000));
  await expect.element(popup.getByText("Explain this")).not.toBeInTheDocument();
  await expect.element(popup.getByText("Inspect source files")).toBeVisible();
  await popup.getByRole("button", { name: "Latest" }).click();
  await popup.getByRole("button", { name: /Removed/ }).click();
  await expect.element(popup.getByText("4k → 1k")).toBeVisible();
  await popup.getByRole("button", { name: "Inspect call" }).click();
  await expect.element(popup.getByText("Call 2", { exact: true })).toBeVisible();
});
