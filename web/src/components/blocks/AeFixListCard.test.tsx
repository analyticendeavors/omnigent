import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aeFixCardOf } from "@/lib/aeFixCard";
import { AE_MASTER_CHAT_QUERY_KEY } from "@/lib/aeMasterChat";
import { changed, fixSchema } from "@/lib/aeMasterCardFixture";
import { AeFixListCard } from "./AeFixListCard";
import { ApprovalCard } from "./ApprovalCard";

afterEach(cleanup);

const draw = () => {
  const onChoose = vi.fn();
  render(
    <MemoryRouter>
      <AeFixListCard card={aeFixCardOf(fixSchema())!} onChoose={onChoose} />
    </MemoryRouter>,
  );
  return onChoose;
};

describe("AeFixListCard", () => {
  it("gives a box only to a row with a fix, and says so on the others", () => {
    draw();
    expect(screen.getByRole("group", { name: "Fixes" })).toBeDefined();
    expect(screen.getByText(/An answer from the iPhone app is not counted/)).toBeDefined();
    expect(screen.getAllByTestId("ae-fix-row")).toHaveLength(3);
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    expect(screen.getByText("No fix offered; open it to decide")).toBeDefined();
    expect(screen.getByRole("link", { name: "Lead one" }).getAttribute("href")).toContain("/c/");
  });

  it("submits a true or false for each row with a fix only, once", () => {
    const onChoose = draw();
    fireEvent.click(screen.getByRole("button", { name: "Fix 1 ticked" }));
    fireEvent.click(screen.getByRole("button", { name: "Fix 1 ticked" }));
    expect(onChoose).toHaveBeenCalledExactlyOnceWith({
      choice: "Fix ticked",
      f1: true,
      f2: false,
    });
  });

  it("disables Fix with nothing ticked", () => {
    draw();
    fireEvent.click(screen.getByRole("checkbox", { name: "Close side chat: Side talk" }));
    expect(screen.getByRole("button", { name: "Fix 0 ticked" }).hasAttribute("disabled")).toBe(
      true,
    );
  });
});

describe("the fix list in a pop-up", () => {
  const MASTER = "c".repeat(32);
  const popUp = (
    conversationId = MASTER,
    schema = fixSchema(),
    requester: string | null = null,
  ) => {
    const client = new QueryClient();
    client.setQueryData(AE_MASTER_CHAT_QUERY_KEY, { sessionId: MASTER, waiting: 0, unseen: false });
    return render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ApprovalCard
            elicitationId="elic_fix"
            message="Master chat · 2 fixes offered · ref 7Q2K"
            phase="pre_tool_use"
            policyName="claude_native_permission"
            contentPreview=""
            requestedSchema={schema}
            status="pending"
            response={null}
            conversationId={conversationId}
            requester={requester as never}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it("is drawn in the registered master chat", () => {
    popUp();
    expect(screen.getByTestId("ae-fix-card")).toBeDefined();
  });

  it("is the ordinary form in any other chat", () => {
    popUp("d".repeat(32));
    expect(screen.queryByTestId("ae-fix-card")).toBeNull();
    expect(screen.getByTestId("approval-card")).toBeDefined();
  });

  it("is the ordinary form for data that does not check out", () => {
    popUp(
      MASTER,
      changed(fixSchema(), (card) => void (card.v = 2)),
    );
    expect(screen.queryByTestId("ae-fix-card")).toBeNull();
    expect(screen.getByTestId("approval-card")).toBeDefined();
  });
});
