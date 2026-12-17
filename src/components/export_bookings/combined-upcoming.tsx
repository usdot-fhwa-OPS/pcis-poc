import { ReactNode } from "react";
import { CellContext, ColumnDef } from "@tanstack/react-table";
import { Badge } from "../ui/badge";
import { cn } from "../../lib/utils";
import { BADGE_SHAPE } from "../cargo/cargo-badge-styles";
import type { BlRow } from "../bco_bookings/bl-columns";
import type { BookingRow } from "./export-booking-columns";

// Home (Dec 2026): Upcoming lists Bills of Lading (import) and export bookings in one table. Each row keeps its
// own row data, so the search box matches a BL, a booking number or any unit ID on either.
export type UpcomingRow = { kind: "import"; row: BlRow } | { kind: "export"; row: BookingRow };

export const combineRows = (imports: BlRow[], exports: BookingRow[]): UpcomingRow[] => [
  ...imports.map((row) => ({ kind: "import" as const, row })),
  ...exports.map((row) => ({ kind: "export" as const, row })),
];

const TYPE_COLORS = {
  import: "bg-sky-50 hover:bg-sky-50/80 text-sky-700",
  export: "bg-violet-50 hover:bg-violet-50/80 text-violet-700",
};

export const typeColumn: ColumnDef<UpcomingRow> = {
  id: "type",
  header: "Type",
  cell: ({ row }) => (
    <Badge className={cn(BADGE_SHAPE, TYPE_COLORS[row.original.kind])}>{row.original.kind === "import" ? "Import" : "Export"}</Badge>
  ),
};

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
export function combineColumns(
  importColumns: ColumnDef<BlRow>[],
  exportColumns: ColumnDef<BookingRow>[],
  pairs: Record<string, string | null>,
  headers: Record<string, string> = {}
): ColumnDef<UpcomingRow>[] {
  return [
    typeColumn,
    ...importColumns.map((importCol): ColumnDef<UpcomingRow> => {
      const id = idOf(importCol) ?? "";
      const exportId = pairs[id];
      const exportCol = exportId ? exportColumns.find((c) => idOf(c) === exportId) : undefined;
      return {
        id,
        header: headers[id] ?? (importCol.header as ColumnDef<UpcomingRow>["header"]),
        cell: ({ row }) =>
          row.original.kind === "import" ? renderCell(importCol, row.original.row) : renderCell(exportCol, row.original.row),
      };
    }),
  ];
}
