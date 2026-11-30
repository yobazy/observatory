// A CSV or TSV file as a grid in the preview: read-only, its header pinned,
// numbers right-aligned, a click on a heading sorts by it (again to reverse,
// a third time back to the file's order). Parsed with Papa Parse, laid out
// with TanStack Table.
import { useMemo, useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { compareCells, parseSheet } from "../nebula/csv";

export function CsvView({ path, text }: { path: string; text: string }) {
  const sheet = useMemo(() => parseSheet(text, path), [text, path]);
  const [sorting, setSorting] = useState<SortingState>([]);
  const columns = useMemo<ColumnDef<string[]>[]>(
    () =>
      sheet.header.map((name, i) => ({
        id: String(i),
        header: name,
        accessorFn: (row) => row[i],
        sortingFn: (a, b) => compareCells(a.original[i], b.original[i], sheet.numeric[i]),
      })),
    [sheet],
  );
  const table = useReactTable({
    data: sheet.rows,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <div className="csv">
      <div className="csv-scroll">
        <table className="csv-table">
          <thead>
            {table.getHeaderGroups().map((g) => (
              <tr key={g.id}>
                <th className="csv-n" aria-label="Row" />
                {g.headers.map((h) => {
                  const dir = h.column.getIsSorted();
                  return (
                    <th
                      key={h.id}
                      className={sheet.numeric[Number(h.id)] ? "is-num" : undefined}
                      aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : "none"}
                    >
                      <button onClick={h.column.getToggleSortingHandler()} title="Sort by this column">
                        {flexRender(h.column.columnDef.header, h.getContext())}
                        <span className="csv-sort" aria-hidden>
                          {dir === "asc" ? "↑" : dir === "desc" ? "↓" : ""}
                        </span>
                      </button>
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((r) => (
              <tr key={r.id}>
                <td className="csv-n">{r.index + 1}</td>
                {r.getVisibleCells().map((c) => (
                  <td key={c.id} className={sheet.numeric[Number(c.column.id)] ? "is-num" : undefined} title={String(c.getValue() ?? "")}>
                    {String(c.getValue() ?? "")}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <footer className="csv-foot">
        <span>
          {sheet.rows.length.toLocaleString()} {sheet.rows.length === 1 ? "row" : "rows"} · {sheet.header.length}{" "}
          {sheet.header.length === 1 ? "column" : "columns"}
          {sheet.more > 0 && ` · ${sheet.more.toLocaleString()} more not shown`}
        </span>
        {sheet.problem && <span className="csv-problem">{sheet.problem}</span>}
      </footer>
    </div>
  );
}
