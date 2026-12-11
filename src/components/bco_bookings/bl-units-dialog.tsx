import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Badge } from "../ui/badge";
import { Input } from "../ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { cn } from "../../lib/utils";
import { BADGE_SHAPE, HOLD_COLORS } from "../cargo/cargo-badge-styles";
import { CargoStatusBadge } from "./cargo-status-badge";
import { BillOfLading, unitStage } from "./bill-of-lading-client";

type BlUnitsDialogProps = {
  bl: BillOfLading | null;
  onClose: () => void;
};

// Every cargo unit on a Bill of Lading (they can number 50 or more), searchable, with status, holds and reservation.
export function BlUnitsDialog({ bl, onClose }: BlUnitsDialogProps) {
  return (
    <Dialog open={bl !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl gap-4 p-0 text-left max-h-[calc(100dvh-2rem)] grid-rows-[auto_auto_minmax(0,1fr)]">
        {bl && <UnitsList key={bl.billOfLading ?? bl.units[0]?.cargoUnitID} bl={bl} />}
      </DialogContent>
    </Dialog>
  );
}

function UnitsList({ bl }: { bl: BillOfLading }) {
  const [search, setSearch] = useState("");
  const units = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bl.units.filter(
      (u) => !q || [u.cargoUnitID, u.containerStatus, u.yardBlock, u.reservation?.confirmationCode, ...u.holds].some((v) => v?.toLowerCase().includes(q))
    );
  }, [bl, search]);

  return (
    <>
      <DialogHeader className="flex flex-row items-center gap-0 min-h-[53px] p-4 border-b">
        <DialogTitle className="text-lg">
          Cargo Units on {bl.billOfLading ?? "this cargo"} <span className="font-normal text-muted-foreground">({bl.units.length})</span>
        </DialogTitle>
      </DialogHeader>
      <div className="px-4">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none" />
          <Input
            placeholder="Search unit ID, status, hold, yard or confirmation code"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 pl-8 text-sm"
          />
        </div>
      </div>
      <div className="px-4 pb-4 min-h-0 overflow-y-auto">
        <div className="rounded-md border">
          <Table>
            <TableHeader className="sticky top-0 bg-white">
              <TableRow>
                <TableHead>Cargo Unit ID</TableHead>
                <TableHead>Cargo Status</TableHead>
                <TableHead>Holds</TableHead>
                <TableHead>Yard</TableHead>
                <TableHead>Weight</TableHead>
                <TableHead>Reservation</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {units.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="h-14 text-center text-muted-foreground">No units match.</TableCell>
                </TableRow>
              ) : (
                units.map((u) => (
                  <TableRow key={u.cargoUnitID}>
                    <TableCell className="whitespace-nowrap font-medium">{u.cargoUnitID}</TableCell>
                    <TableCell><CargoStatusBadge status={u.containerStatus} /></TableCell>
                    <TableCell>
                      {u.holds.length === 0 ? (
                        <Badge className={cn(BADGE_SHAPE, HOLD_COLORS.cleared)}>Cleared</Badge>
                      ) : (
                        <Badge className={cn(BADGE_SHAPE, HOLD_COLORS.active)}>{u.holds.join(", ")}</Badge>
                      )}
                    </TableCell>
                    <TableCell>{u.yardBlock ?? "—"}</TableCell>
                    <TableCell className="whitespace-nowrap">{u.weight !== null && u.weight !== "" ? `${u.weight}${u.weightUnit ? ` ${u.weightUnit}` : ""}` : "—"}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {u.reservedByOther ? (
                        <span className="text-xs text-gray-500">Another Transportation Coordinator</span>
                      ) : u.reservation ? (
                        <span>
                          {u.reservation.confirmationCode}
                          <span className="block text-xs text-gray-500">{STAGE_LABEL[unitStage(u)]}</span>
                        </span>
                      ) : (
                        "—"
                      )}
                    </TableCell>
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

const STAGE_LABEL = { upcoming: "Ended", ongoing: "Ongoing", completed: "Picked up", other: "" } as const;
