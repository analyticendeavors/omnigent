// Table labels for a question's "Read first" reading (omnigent-ae, 2026-12-01), so a narrow
// card can draw each row as a card with its column names (AeReadFirst.css).

/**
 * Give every body cell its column's header as `data-ae-label`, and mark a two-column table
 * `data-ae-pairs`: its header row is usually the first label and value pair, not column names.
 * Explicit ARIA roles keep the table's rows and headers for screen readers when the narrow
 * layout sets `display: block` on its parts.
 */
export function aeLabelReadingTables(root: HTMLElement): void {
  const role = (el: Element, value: string) => {
    if (el.getAttribute("role") !== value) el.setAttribute("role", value);
  };
  for (const table of root.querySelectorAll("table")) {
    role(table, "table");
    for (const group of table.querySelectorAll("thead, tbody")) role(group, "rowgroup");
    for (const row of table.querySelectorAll("tr")) role(row, "row");
    for (const th of table.querySelectorAll("thead th")) role(th, "columnheader");
    for (const td of table.querySelectorAll("tbody td")) role(td, "cell");
    const heads = Array.from(table.querySelectorAll("thead th"), (th) =>
      (th.textContent ?? "").trim(),
    );
    if (heads.length === 2) table.setAttribute("data-ae-pairs", "");
    else table.removeAttribute("data-ae-pairs");
    for (const row of table.querySelectorAll("tbody tr")) {
      Array.from(row.children).forEach((cell, index) => {
        const label = heads[index] ?? "";
        if (cell.getAttribute("data-ae-label") !== label) cell.setAttribute("data-ae-label", label);
      });
    }
  }
}
