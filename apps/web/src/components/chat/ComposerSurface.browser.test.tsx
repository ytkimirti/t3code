import { expect, it } from "vite-plus/test";
import "~/index.css";
import { render } from "../../../test/render";
import { ComposerBanner } from "./ComposerBanner";
import { ComposerSurface, composerMainSurfaceClassName } from "./ComposerSurface";

it.each(["#ffffff14", "#333333"])(
  "covers scrolling chat without backdrop filters for %s",
  async (fill) => {
    await using screen = await render(
      <>
        <ComposerSurface.Shell>Plain</ComposerSurface.Shell>
        <ComposerSurface.Shell contextRow>
          <ComposerSurface.Host>With context</ComposerSurface.Host>
          <ComposerSurface.ContextStrip>Context</ComposerSurface.ContextStrip>
        </ComposerSurface.Shell>
        <ComposerSurface.Shell>
          <ComposerBanner.Surface>Notice</ComposerBanner.Surface>
          <div data-slot="attached-card" className={composerMainSurfaceClassName()}>
            Attached
          </div>
        </ComposerSurface.Shell>
      </>,
    );
    for (const color of ["--card", "--surface-raised", "--app-theme-surface-raised"]) {
      screen.container.style.setProperty(color, fill);
    }
    screen.container.style.setProperty("--background", "#121212");
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) throw new Error("Missing canvas context");
    for (const [selector, pseudo] of [
      ['[data-slot="composer-shell"]', "::before"],
      ['[data-slot="composer-host"]', "::before"],
      ['[data-slot="composer-context-strip"]', null],
      ["[data-composer-banner-surface]", "::before"],
      ['[data-slot="attached-card"]', null],
    ] as const) {
      const surface = screen.container.querySelector(selector);
      if (!surface) throw new Error(`Missing ${selector}`);
      const style = getComputedStyle(surface, pseudo);
      expect(style.backdropFilter, selector).toBe("none");
      expect(style.backgroundImage, selector).toContain("rgb(18, 18, 18)");
      if (!selector.includes("context-strip")) {
        expect(style.backgroundImage, selector).toContain(
          fill === "#ffffff14" ? "rgba(255, 255, 255, 0.08)" : "rgb(51, 51, 51)",
        );
      }
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = style.backgroundColor;
      ctx.fillRect(0, 0, 1, 1);
      expect(ctx.getImageData(0, 0, 1, 1).data[3], selector).toBe(255);
    }
  },
);
