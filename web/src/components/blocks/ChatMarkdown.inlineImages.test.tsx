// Images in chat markdown render inline only from sources that cannot leak:
// a local file through the same-origin workspace filesystem route, or a raster
// data URL. A remote image stays blocked, showing its alt text.

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileViewerContext } from "@/shell/FileViewerContext";
import { FilePathAwareMessageResponse } from "./ChatMarkdown";

afterEach(cleanup);

const openFile = vi.fn();
const FILE_VIEWER = {
  openFile,
  openGithubTab: () => {},
  isChangedPath: () => false,
  conversationId: "conv_1" as string | undefined,
  workspaceRoot: "/home/u/ws" as string | null,
  workspaceHome: "/home/u",
};

function renderMarkdown(markdown: string): HTMLElement {
  openFile.mockClear();
  return render(
    <FileViewerContext.Provider value={FILE_VIEWER}>
      <FilePathAwareMessageResponse>{markdown}</FilePathAwareMessageResponse>
    </FileViewerContext.Provider>,
  ).container;
}

const FS_ROUTE = "/v1/sessions/conv_1/resources/environments/default/filesystem";

describe("inline chat images", () => {
  it("loads a workspace image through the same-origin filesystem route", async () => {
    renderMarkdown("![contact sheet](/home/u/ws/out/sheet.png)");

    const img = await screen.findByRole("img", { name: "contact sheet" });
    expect(img.getAttribute("src")).toBe(`${FS_ROUTE}/out/sheet.png?download=true`);

    fireEvent.click(screen.getByRole("button", { name: "Open image: contact sheet" }));
    expect(openFile).toHaveBeenCalledWith("out/sheet.png");
  });

  it("loads an image outside the workspace with the host base", async () => {
    renderMarkdown("![render](/home/u/Videos/x/frame.jpg)");

    const img = await screen.findByRole("img", { name: "render" });
    expect(img.getAttribute("src")).toBe(
      `${FS_ROUTE}/home/u/Videos/x/frame.jpg?download=true&base=host`,
    );
  });

  it("renders a raster data URL inline", async () => {
    const src = "data:image/png;base64,AAAA";
    renderMarkdown(`![dot](${src})`);

    const img = await screen.findByRole("img", { name: "dot" });
    expect(img.getAttribute("src")).toBe(src);
  });

  it.each([
    "https://attacker.example/pixel.png",
    "//attacker.example/pixel.png",
    "/home/u/ws/out/diagram.svg",
    "data:image/svg+xml;base64,PHN2Zz4=",
  ])("blocks %s and keeps the alt text", async (src) => {
    const container = renderMarkdown(`![leak](${src})`);

    expect(await screen.findByText("[Image blocked: leak]")).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
  });
});
