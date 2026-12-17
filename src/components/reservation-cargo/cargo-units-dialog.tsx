import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Badge } from "../ui/badge";
import { Input } from "../ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { cn } from "../../lib/utils";
import { BADGE_SHAPE, HOLD_COLORS } from "../cargo/cargo-badge-styles";
import { holdLabel } from "../cargo/cargo-availability";
import { CargoStatusBadge } from "../bco_bookings/cargo-status-badge";

// One row of the units list. Leave a field undefined to leave its column out (e.g. no Reservation column).
export type CargoUnitListRow = {
  cargoUnitID: string;
  containerStatus?: string | null;
  holds?: string[];
  // Export units: the kind of cargo (Ro-Ro, Breakbulk, Project) and what it is.
  cargoType?: string | null;
  description?: string | null;
  yardBlock?: string | null;
  weight?: string | number | null;
  weightUnit?: string | null;
  hazmatClass?: string | null;
  // e.g. { title: "PCIS-AB12-CD34", detail: "Ongoing" }, or { title: "", detail: "Another Transportation Coordinator" }.
  reservation?: { title: string; detail?: string } | null;
};

// How many IDs a cell shows before "+N more"; a Bill of Lading can have 50 or more units.
const PREVIEW_UNITS = 3;

// A count, the first few IDs and "View all": the same compact Cargo Units cell in every table.
export function CargoUnitsSummary({
  ids,
  heading,
  note,
  total,
  onView,
}: {
  ids: string[];
  // Defaults to "3 units".
  heading?: string;
  // An extra grey line, e.g. "2 more on a reservation".
  note?: string;
  // How many "View all" opens, when that's more than the IDs counted here.
  total?: number;
  onView?: () => void;
}) {
  const shown = ids.slice(0, PREVIEW_UNITS);
  const more = ids.length - shown.length;
  return (
    <div className="grid gap-0.5 min-w-[160px]">
      <span className="font-medium">{heading ?? `${ids.length} unit${ids.length === 1 ? "" : "s"}`}</span>
      {ids.length > 0 && (
        <span className="text-xs text-gray-500">
          {shown.join(", ")}
          {more > 0 ? ` +${more} more` : ""}
        </span>
      )}
      {note && <span className="text-xs text-gray-500">{note}</span>}
      {onView && (
        <button type="button" className="w-fit text-xs text-blue-600 hover:underline" onClick={onView}>
          View all {total ?? ids.length}
        </button>
      )}
    </div>
  );
}

type CargoUnitsDialogProps = {
  // null closes it. The list is read on every render, so pass the latest data and it updates live.
  open: boolean;
  title: string;
  units: CargoUnitListRow[];
  onClose: () => void;
};

// Every cargo unit (on a Bill of Lading, or on a reservation), searchable.
export function CargoUnitsDialog({ open, title, units, onClose }: CargoUnitsDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-2xl gap-4 p-0 text-left grid-rows-[auto_auto_minmax(0,1fr)]">
        {open && <UnitsList key={title} title={title} units={units} />}
      </DialogContent>
    </Dialog>
  );
}

function UnitsList({ title, units }: { title: string; units: CargoUnitListRow[] }) {
  const [search, setSearch] = useState("");
  const has = (pick: (u: CargoUnitListRow) => unknown) => units.some((u) => pick(u) !== undefined);
  const cols = {
    status: has((u) => u.containerStatus),
    holds: has((u) => u.holds),
    hazmat: units.some((u) => u.hazmatClass),
    reservation: has((u) => u.reservation),
    type: has((u) => u.cargoType),
    description: has((u) => u.description),
    yard: has((u) => u.yardBlock),
  };
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return units.filter(
      (u) =>
        !q ||
        [u.cargoUnitID, u.containerStatus, u.cargoType, u.description, u.yardBlock, u.reservation?.title, u.reservation?.detail, ...(u.holds ?? []).map(holdLabel)].some((v) =>
          v?.toLowerCase().includes(q)
        )
    );
  }, [units, search]);
  const columnCount = 2 + Number(cols.yard) + Number(cols.type) + Number(cols.description) + Number(cols.status) + Number(cols.holds) + Number(cols.hazmat) + Number(cols.reservation);

  return (
    <>
      <DialogHeader className="flex flex-row items-center gap-0 min-h-[53px] p-4 border-b">
        <DialogTitle className="text-lg">
          {title} <span className="font-normal text-muted-foreground">({units.length})</span>
        </DialogTitle>
      </DialogHeader>
      <div className="px-4">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none" />
          <Input placeholder="Search the units" value={search} onChange={(e) => setSearch(e.target.value)} className="h-8 pl-8 text-sm" />
        </div>
      </div>
      <div className="px-4 pb-4 min-h-0 overflow-y-auto">
        <div className="rounded-md border">
          <Table>
            <TableHeader className="sticky top-0 bg-white">
              <TableRow>
                <TableHead>Cargo Unit ID</TableHead>
                {cols.type && <TableHead>Type</TableHead>}
                {cols.description && <TableHead>Description</TableHead>}
                {cols.status && <TableHead>Cargo Status</TableHead>}
                {cols.holds && <TableHead>Holds</TableHead>}
                {cols.yard && <TableHead>Yard</TableHead>}
                <TableHead>Weight</TableHead>
                {cols.hazmat && <TableHead>Hazmat</TableHead>}
                {cols.reservation && <TableHead>Reservation</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={columnCount} className="h-14 text-center text-muted-foreground">No units match.</TableCell>
                </TableRow>
              ) : (
                shown.map((u) => (
                  <TableRow key={u.cargoUnitID}>
                    <TableCell className="whitespace-nowrap font-medium">{u.cargoUnitID}</TableCell>
                    {cols.type && <TableCell className="whitespace-nowrap">{u.cargoType ?? "—"}</TableCell>}
                    {cols.description && <TableCell>{u.description ?? "—"}</TableCell>}
                    {cols.status && <TableCell>{u.containerStatus !== undefined ? <CargoStatusBadge status={u.containerStatus} /> : "—"}</TableCell>}
                    {cols.holds && (
                      <TableCell>
                        {!u.holds ? (
                          "—"
                        ) : u.holds.length === 0 ? (
                          <Badge className={cn(BADGE_SHAPE, HOLD_COLORS.cleared)}>Cleared</Badge>
                        ) : (
                          <Badge className={cn(BADGE_SHAPE, HOLD_COLORS.active)}>{u.holds.map(holdLabel).join(", ")}</Badge>
                        )}
                      </TableCell>
                    )}
                    {cols.yard && <TableCell>{u.yardBlock ?? "—"}</TableCell>}
                    <TableCell className="whitespace-nowrap">
                      {u.weight !== null && u.weight !== undefined && u.weight !== "" ? `${u.weight}${u.weightUnit ? ` ${u.weightUnit}` : ""}` : "—"}
                    </TableCell>
                    {cols.hazmat && <TableCell>{u.hazmatClass ?? "—"}</TableCell>}
                    {cols.reservation && (
                      <TableCell className="whitespace-nowrap">
                        {u.reservation ? (
                          <span>
                            {u.reservation.title}
                            {u.reservation.detail && <span className="block text-xs text-gray-500">{u.reservation.detail}</span>}
                          </span>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </>
  );
}
