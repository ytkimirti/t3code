import { describe, expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { FileChip, ImageChipButton } from "./contextChipParts";

describe("FileChip", () => {
  it("names a file where it sits in the text, without a thumbnail or its size", async () => {
    await using screen = await render(
      <AppAtomRegistryProvider>
        <FileChip
          name="logo.svg"
          isVideo={false}
          accessibleLabel="File attachment, logo.svg, 1 KB"
          tooltip={"logo.svg\n1 KB"}
          onOpen={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    const chip = screen.getByRole("button", { name: "File attachment, logo.svg, 1 KB" });
    await expect.element(chip).toBeVisible();
    expect(chip.element().textContent).toBe("logo.svg");
    expect(screen.container.querySelector("img")).toBeNull();
  });

  it("shows a recorder clip's duration without renaming the file", async () => {
    const name = "Voice-73s-10-02-01.449.wav";
    await using screen = await render(
      <AppAtomRegistryProvider>
        <FileChip
          name={name}
          isVideo={false}
          accessibleLabel={name}
          tooltip={name}
          onOpen={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    await expect.element(screen.getByRole("button", { name })).toHaveTextContent("1:13");
  });

  it("keeps the upload status in its accessible label", async () => {
    await using screen = await render(
      <AppAtomRegistryProvider>
        <FileChip
          name="logo.svg"
          isVideo={false}
          error
          accessibleLabel="Retry upload for logo.svg"
          suffix="upload failed"
          tooltip="logo.svg"
          onOpen={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(screen.getByRole("button", { name: "Retry upload for logo.svg, upload failed" }))
      .toBeInTheDocument();
  });
});

describe("ImageChipButton", () => {
  it("shows a screenshot's position in the voice clip in the message", async () => {
    const name = "Screenshot 73.2s into Voice-10-02-01.449.png";
    await using screen = await render(
      <AppAtomRegistryProvider>
        <ImageChipButton name={name} size="1 KB" />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(screen.getByRole("button", { name: `Image attachment, ${name}, 1 KB` }))
      .toHaveTextContent("1:13.2 · 10:02:01.449");
  });
  it("keeps the upload status in its accessible label", async () => {
    await using screen = await render(
      <AppAtomRegistryProvider>
        <ImageChipButton name="photo.png" size="1 KB" suffix="upload failed" onClick={() => {}} />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(
        screen.getByRole("button", { name: "Image attachment, photo.png, 1 KB, upload failed" }),
      )
      .toBeInTheDocument();
  });
});
