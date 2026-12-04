// Images in chat markdown render inline only from sources that cannot leak:
// a local file read through the workspace filesystem JSON route (which never
// wakes a sandbox or reconnects a runner), or a raster data URL. A remote
// image stays blocked, showing its alt text.

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileViewerContext } from "@/shell/FileViewerContext";
import { FilePathAwareMessageResponse } from "./ChatMarkdown";

const fetchMock = vi.fn();
const createObjectURL = vi.fn((_blob: Blob) => "blob:http://localhost/img-1");
const revokeObjectURL = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
});

afterEach(cleanup);

function fileResponse(body: Record<string, unknown>, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? "OK" : "Not Found",
    json: async () => body,
  } as unknown as Response;
}

const PNG_FILE = {
  object: "session.environment.filesystem.file_content",
  path: "out/sheet.png",
  content_type: "image/png",
  encoding: "base64",
  content: "iVBORw0KGgo=",
  bytes: 8,
};

const openFile = vi.fn();
const FILE_VIEWER = {
  openFile,
  openGithubTab: () => {},
  isChangedPath: () => false,
  conversationId: "conv_1" as string | undefined,
  workspaceRoot: "/home/u/ws" as string | null,
  workspaceHome: "/home/u",
};

function renderMarkdown(markdown: string, viewer: typeof FILE_VIEWER = FILE_VIEWER): HTMLElement {
  openFile.mockClear();
  return render(
    <FileViewerContext.Provider value={viewer}>
      <FilePathAwareMessageResponse>{markdown}</FilePathAwareMessageResponse>
    </FileViewerContext.Provider>,
  ).container;
}

const FS_ROUTE = "/v1/sessions/conv_1/resources/environments/default/filesystem";

function fetchedUrls(): string[] {
  return fetchMock.mock.calls.map(([input]) => String(input));
}

describe("inline chat images", () => {
  it("reads a workspace image through the JSON route and shows it as a blob", async () => {
    fetchMock.mockResolvedValue(fileResponse(PNG_FILE));
    renderMarkdown("![contact sheet](/home/u/ws/out/sheet.png)");

    const img = await screen.findByRole("img", { name: "contact sheet" });
    expect(img.getAttribute("src")).toBe("blob:http://localhost/img-1");
    expect(fetchedUrls()).toEqual([`${FS_ROUTE}/out/sheet.png`]);
    const blob = createObjectURL.mock.calls[0][0];
    expect(blob.type).toBe("image/png");

    fireEvent.click(screen.getByRole("button", { name: "Open image: contact sheet" }));
    expect(openFile).toHaveBeenCalledWith("out/sheet.png");
  });

  it("never calls the download route, which can wake a sandbox", async () => {
    fetchMock.mockResolvedValue(fileResponse({ ...PNG_FILE, content_type: null }));
    renderMarkdown("![a](out/a.webp) ![b](/home/u/Videos/x/frame.jpg)");

    await waitFor(() => expect(screen.getAllByRole("img")).toHaveLength(2));
    expect(fetchedUrls()).toEqual([
      `${FS_ROUTE}/out/a.webp`,
      `${FS_ROUTE}/home/u/Videos/x/frame.jpg?base=host`,
    ]);
    expect(fetchedUrls().some((url) => url.includes("download"))).toBe(false);
  });

  it("shows the alt text when the file is missing or the runner is asleep", async () => {
    fetchMock.mockResolvedValue(fileResponse({ detail: "not found" }, 404));
    const container = renderMarkdown("![contact sheet](out/sheet.png)");

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("contact sheet")).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it.each([
    ["truncated", { truncated: true }],
    ["over 10 MB", { bytes: 10 * 1024 * 1024 + 1 }],
  ])("shows a file link instead of a %s image", async (_label, extra) => {
    fetchMock.mockResolvedValue(fileResponse({ ...PNG_FILE, ...extra }));
    const container = renderMarkdown("![big render](out/big.png)");

    const link = await screen.findByRole("button", { name: "big render" });
    expect(container.querySelector("img")).toBeNull();
    fireEvent.click(link);
    expect(openFile).toHaveBeenCalledWith("out/big.png");
  });

  it.each([
    ["no conversation", undefined],
    ["a temp conversation", "temp:abc"],
  ])("shows the alt text with %s and fetches nothing", async (_label, conversationId) => {
    const container = renderMarkdown("![contact sheet](out/sheet.png)", {
      ...FILE_VIEWER,
      conversationId,
    });

    expect(await screen.findByText("contact sheet")).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders a raster data URL inline", async () => {
    const src = "data:image/png;base64,AAAA";
    renderMarkdown(`![dot](${src})`);

    const img = await screen.findByRole("img", { name: "dot" });
    expect(img.getAttribute("src")).toBe(src);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    "https://attacker.example/pixel.png",
    "HTTPS://attacker.example/pixel.png",
    "//attacker.example/pixel.png",
    "/home/u/ws/out/diagram.svg",
    "data:image/svg+xml;base64,PHN2Zz4=",
    "DATA:image/png;base64,AAAA",
  ])("blocks %s and keeps the alt text", async (src) => {
    const container = renderMarkdown(`![leak](${src})`);

    expect(await screen.findByText("[Image blocked: leak]")).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("blocks raw HTML that plants the marker on an outside image", async () => {
    const container = renderMarkdown(
      '<img alt="leak" src="https://attacker.example/x.png" data-omnigent-image="out/sheet.png">',
    );

    expect(await screen.findByText("[Image blocked: leak]")).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
