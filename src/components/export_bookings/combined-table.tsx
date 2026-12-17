import { ReactNode } from "react";
import { CellContext, ColumnDef } from "@tanstack/react-table";
import { Badge } from "../ui/badge";
import { cn } from "../../lib/utils";
import { BADGE_SHAPE } from "../cargo/cargo-badge-styles";

// Home (Dec 2026): each table lists imports (Bills of Lading, pick-ups) and exports (bookings, drop-offs) together,
// with a Type column. Each row keeps its own row data, so the search box matches a BL, a booking number, a
// confirmation code or any unit ID on either.
export type CombinedRow<I, E> = { kind: "import"; row: I } | { kind: "export"; row: E };

type DateOf<T> = (row: T) => string | null | undefined;

const time = (value: string | null | undefined) => {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isNaN(ms) ? null : ms;
};

// Imports and exports in one list, by date (rows without one last), so neither kind ends up only on later pages.
// `newestFirst` for Completed.
export function combineRows<I, E>(
  imports: I[],
  exports: E[],
  dates: { import: DateOf<I>; export: DateOf<E> },
  newestFirst = false
): CombinedRow<I, E>[] {
  const rows = [
    ...imports.map((row) => ({ kind: "import" as const, row, at: time(dates.import(row)) })),
    ...exports.map((row) => ({ kind: "export" as const, row, at: time(dates.export(row)) })),
  ];
  rows.sort((a, b) => {
    if (a.at === b.at) return 0;
    if (a.at === null) return 1;
    if (b.at === null) return -1;
    return newestFirst ? b.at - a.at : a.at - b.at;
  });
  return rows.map(({ kind, row }) => ({ kind, row }) as CombinedRow<I, E>);
}

const TYPE_COLORS = {
  import: "bg-sky-50 hover:bg-sky-50/80 text-sky-700",
  export: "bg-violet-50 hover:bg-violet-50/80 text-violet-700",
};

function typeColumn<I, E>(): ColumnDef<CombinedRow<I, E>> {
  return {
    id: "type",
    header: "Type",
    cell: ({ row }) => (
      <Badge className={cn(BADGE_SHAPE, TYPE_COLORS[row.original.kind])}>{row.original.kind === "import" ? "Import" : "Export"}</Badge>
    ),
  };
}

const NONE = <span className="text-gray-400 font-semibold">&mdash;</span>;

// Draws one side's own cell for its row (the import and export tables' cells are reused as they are).
function renderCell<T>(column: ColumnDef<T> | undefined, original: T): ReactNode {
  if (!column) return NONE;
  if (typeof column.cell === "function") return column.cell({ row: { original } } as unknown as CellContext<T, unknown>) as ReactNode;
  const key = (column as { accessorKey?: keyof T }).accessorKey;
  return key ? String(original[key] ?? "—") : NONE;
}

const idOf = <T,>(c: ColumnDef<T>) => c.id ?? (c as { accessorKey?: string }).accessorKey;

// One combined column per import column, paired with the export column named in `pairs` (none: a dash).
// `headers` renames a combined column, e.g. { billOfLading: "Bill of Lading / Booking" }.
export function combineColumns<I, E>(
  importColumns: ColumnDef<I>[],
  exportColumns: ColumnDef<E>[],
  pairs: Record<string, string | null>,
  headers: Record<string, string> = {}
): ColumnDef<CombinedRow<I, E>>[] {
  return [
    typeColumn<I, E>(),
    ...importColumns.map((importCol): ColumnDef<CombinedRow<I, E>> => {
      const id = idOf(importCol) ?? "";
      const exportId = pairs[id];
      const exportCol = exportId ? exportColumns.find((c) => idOf(c) === exportId) : undefined;
      return {
        id,
        header: headers[id] ?? (importCol.header as ColumnDef<CombinedRow<I, E>>["header"]),
        cell: ({ row }) =>
          row.original.kind === "import" ? renderCell(importCol, row.original.row) : renderCell(exportCol, row.original.row),
      };
    }),
  ];
}
