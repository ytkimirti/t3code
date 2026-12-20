import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { ScheduledTasksToolbar } from "./ScheduledTasksToolbar";

it("aligns the view switch with the search and create controls and wraps search on narrow screens", async () => {
  const change = vi.fn();
  await page.viewport(920, 600);
  await using screen = await render(
    <div className="@container mx-6.5">
      <ScheduledTasksToolbar
        history={false}
        taskCount={16}
        runCount="97"
        query=""
        onQueryChange={vi.fn()}
        onViewChange={change}
        onCreate={vi.fn()}
      />
    </div>,
  );
  const runs = screen.getByRole("button", { name: "Runs 97" });
  const create = screen.getByRole("button", { name: "New task" });
  const views = screen.getByRole("group", { name: "Scheduled tasks" });
  const search = screen.getByRole("searchbox");
  await expect.element(runs).toBeVisible();
  const rect = () => search.element().closest('[data-slot="input-group"]')!.getBoundingClientRect();
  const desktop = rect();
  for (const control of [views, create]) {
    const box = control.element().getBoundingClientRect();
    expect(box.top).toBeCloseTo(desktop.top);
    expect(box.height).toBeCloseTo(desktop.height);
  }
  for (const toggle of [screen.getByRole("button", { name: "Tasks 16" }), runs]) {
    const button = toggle.element();
    const bounds = button.getBoundingClientRect();
    const content = document.createRange();
    content.selectNodeContents(button.firstElementChild!);
    const inner = content.getBoundingClientRect();
    expect(inner.left - bounds.left).toBeGreaterThanOrEqual(10);
    expect(bounds.right - inner.right).toBeGreaterThanOrEqual(9);
  }
  await userEvent.click(runs);
  expect(change).toHaveBeenCalledWith(true);
  await page.viewport(360, 600);
  expect(views.element().getBoundingClientRect().top).toBeCloseTo(
    create.element().getBoundingClientRect().top,
  );
  expect(rect().top).toBeGreaterThanOrEqual(create.element().getBoundingClientRect().bottom);
  expect(views.element().getBoundingClientRect().right).toBeLessThan(
    create.element().getBoundingClientRect().left,
  );
});
