import { useMemo, useState } from "react";
import { ColumnDef } from "@tanstack/react-table";
import { UserPlus } from "lucide-react";
import { Button } from "../ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../ui/tooltip";
import { DataTable } from "../terminal-bookings/data-table";
import { BlAssignmentBadge } from "./bl-assignment-badge";
import { AssignBillOfLadingDialog } from "./assign-bill-of-lading-dialog";
import { BlUnitsDialog } from "./bl-units-dialog";
import { BillOfLading } from "./bill-of-lading-client";
import {
  asVisitUnit,
  BlRow,
  blIdColumn,
  blSummaryColumns,
  pickedUpColumns,
  TAB_CLASS,
  TABS_LIST_CLASS,
  toBlRows,
  toUnitRows,
  unitColumns,
  UnitRow,
  useBillsOfLading,
} from "./bl-columns";
import { NameWithEmail } from "../reservation-cargo/name-with-email";
import { VisitStatusCell } from "../reservation-cargo/visit-cells";
import { User } from "../users/columns";

type BcoReservationTabsProps = {
  // Bump to reload, e.g. from the live cargo-update channel.
  refreshKey?: number;
  fetchTransportationCoordinators: () => Promise<User[] | undefined>;
};

// The BCO's view (Dec 2026): Bills of Lading from the reservation backend. The BCO assigns a whole BL to one or more
// Transportation Coordinators, who reserve its units once released and hold-free. Ongoing and Completed list the
// units on visits, with each visit's status from ActiveReservationsProvider.
export function BcoReservationTabs({ refreshKey, fetchTransportationCoordinators }: BcoReservationTabsProps) {
  const { bills, loaded, error, reload } = useBillsOfLading(refreshKey);
  const [assigning, setAssigning] = useState<string | null>(null);
  const [viewing, setViewing] = useState<BillOfLading | null>(null);

  const upcoming = useMemo(() => toBlRows(bills), [bills]);
  const ongoing = useMemo(() => toUnitRows(bills, "ongoing"), [bills]);
  const completed = useMemo(() => toUnitRows(bills, "completed"), [bills]);

  // The dialog reads the BL from the latest list, so it shows changes made while it's open.
  const assigningBl = assigning ? bills.find((b) => b.billOfLading === assigning) ?? null : null;
  const upcomingColumns = useMemo<ColumnDef<BlRow>[]>(
    () => [blIdColumn, ...blSummaryColumns(setViewing), coordinatorsColumn, assignColumn(setAssigning)],
    []
  );

  return (
    <>
      {error && <p className="mb-2 text-sm text-red-600">Couldn't load your Bills of Lading: {error}</p>}
      {!loaded && <p className="mb-2 text-sm text-gray-500">Loading Bills of Lading…</p>}
      <Tabs defaultValue="upcoming">
        <TabsList className={TABS_LIST_CLASS}>
          <TabsTrigger value="upcoming" className={TAB_CLASS}>Upcoming</TabsTrigger>
          <TabsTrigger value="ongoing" className={TAB_CLASS}>Ongoing</TabsTrigger>
          <TabsTrigger value="completed" className={TAB_CLASS}>Completed</TabsTrigger>
        </TabsList>
        <TabsContent value="upcoming">
          <DataTable columns={upcomingColumns} data={upcoming} searchColumn="billOfLading" searchPlaceholder="Search Bill of Lading..." />
        </TabsContent>
        <TabsContent value="ongoing">
          <DataTable columns={ONGOING_COLUMNS} data={ongoing} />
        </TabsContent>
        <TabsContent value="completed">
          <DataTable columns={COMPLETED_COLUMNS} data={completed} />
        </TabsContent>
      </Tabs>

      <AssignBillOfLadingDialog
        bl={assigningBl}
        fetchTransportationCoordinators={fetchTransportationCoordinators}
        onClose={() => setAssigning(null)}
        onChanged={reload}
      />
      <BlUnitsDialog bl={viewing} onClose={() => setViewing(null)} />
    </>
  );
}

const coordinatorsColumn: ColumnDef<BlRow> = {
  id: "transportationCoordinators",
  header: "Transportation Coordinators",
  cell: ({ row }) => {
    const list = row.original.bl.assignments;
    if (list.length === 0) return <span className="text-gray-400 font-semibold">&mdash;</span>;
    return (
      <div className="grid gap-2">
        {list.map((a) => (
          <div key={a.email} className="flex items-start gap-2">
            <NameWithEmail name={a.name} email={a.email} />
            <BlAssignmentBadge status={a.status} />
          </div>
        ))}
      </div>
    );
  },
};

function assignColumn(onAssign: (billOfLading: string) => void): ColumnDef<BlRow> {
  return {
    id: "assign",
    header: () => <div className="text-center">Assign</div>,
    cell: ({ row }) => {
      const bl = row.original.bl.billOfLading;
      const button = (
        <Button size="sm" variant="outline" disabled={!bl} onClick={() => bl && onAssign(bl)}>
          <UserPlus className="inline-block h-4 w-4" />
          Assign
        </Button>
      );
      if (bl) return <div className="flex justify-center">{button}</div>;
      return (
        <TooltipProvider>
          <Tooltip delayDuration={300}>
            <TooltipTrigger asChild>
              <span className="flex justify-center" tabIndex={0}>{button}</span>
            </TooltipTrigger>
            <TooltipContent>
              <p>This cargo unit has no Bill of Lading, so it can't be assigned. Ask the terminal to add one.</p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      );
    },
  };
}

const ONGOING_COLUMNS: ColumnDef<UnitRow>[] = [
  ...unitColumns("transportationCoordinator"),
  {
    id: "status",
    header: () => <div className="text-center">Status</div>,
    cell: ({ row }) => <VisitStatusCell unit={asVisitUnit(row.original)} />,
  },
];

const COMPLETED_COLUMNS: ColumnDef<UnitRow>[] = [...unitColumns("transportationCoordinator"), ...pickedUpColumns];
