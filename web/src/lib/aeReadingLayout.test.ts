import { afterEach, describe, expect, it } from "vitest";
import { aeLabelReadingTables } from "./aeReadingLayout";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("aeLabelReadingTables", () => {
  it("labels body cells with their column and marks two-column tables", () => {
    document.body.innerHTML = `
      <div id="r">
        <table id="three"><thead><tr><th>Path</th><th>What happens</th><th> Cost </th></tr></thead>
          <tbody><tr><td>Job</td><td>Writes it</td><td>Nothing</td></tr></tbody></table>
        <table id="two"><thead><tr><th>What it changes</th><th>Cards</th></tr></thead>
          <tbody><tr><td>CI</td><td>10 of 10</td></tr></tbody></table>
      </div>`;
    aeLabelReadingTables(document.getElementById("r")!);
    const labels = (id: string) =>
      Array.from(document.querySelectorAll(`#${id} td`), (td) => td.getAttribute("data-ae-label"));
    expect(labels("three")).toEqual(["Path", "What happens", "Cost"]);
    expect(document.getElementById("three")!.hasAttribute("data-ae-pairs")).toBe(false);
    expect(labels("two")).toEqual(["What it changes", "Cards"]);
    expect(document.getElementById("two")!.hasAttribute("data-ae-pairs")).toBe(true);
  });
});
