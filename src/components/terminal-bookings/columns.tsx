import { ColumnDef } from "@tanstack/react-table";
import { Button } from "../ui/button.tsx";
import { useState } from "react";
import { Flag } from "lucide-react";
import {TerminalOperatorDataTableMeta} from './data-table.tsx'

import { saveCargoUnit } from "../cargo/cargo-units-client.tsx";
import { ReservationStatusBadge } from "../reservations/reservation-status.tsx";
import {
  OperatorOutcomeCell,
  VisitPickedUpCell,
  VisitRequestedTimeCell,
  VisitStatusCell,
} from "../reservation-cargo/visit-cells.tsx";
import { NameWithEmail } from "../reservation-cargo/name-with-email.tsx";
import { CargoUnitsSummary } from "../reservation-cargo/cargo-units-dialog.tsx";
import type { ActiveReservation } from "../reservation-cargo/reservation-manager-client.tsx";



// One cargo unit from the page's lists. The rows group these by reservation.
export type OngoingUnitRow = {
  cargoUnitID: string;
  bcoName?: string;
  bcoEmail?: string;
  transopName?: string;
  transopEmail?: string;
  reservationDate?: string;
  reservationTime?: string;
  reservationStatus?: string;
  resPickupDate?: string;
};

// TO Ongoing: one row per reservation. `unit` is one of its units from the page's list (the status and Record
// Outcome cells look the visit up through it); `visit` is missing for a unit with no visit here yet.
export type OngoingReservationRow = {
  key: string;
  unit: OngoingUnitRow;
  visit?: ActiveReservation;
  cargoUnitIDs: string[];
};

// Bill of Lading, Confirmation Code, Cargo Units, BCO, Transportation Coordinator and Date Requested.
const reservationColumns = (onViewUnits: (reservationId: string) => void): ColumnDef<OngoingReservationRow>[] => [
  {
    id: "billOfLading",
    header: "Bill of Lading",
    cell: ({ row }) => row.original.visit?.billOfLading || "—",
  },
  {
    id: "confirmationCode",
    header: "Confirmation Code",
    cell: ({ row }) => row.original.visit?.confirmationCode || "—",
  },
  {
    id: "cargoUnits",
    header: "Cargo Units",
    cell: ({ row }) => {
      const { visit, cargoUnitIDs } = row.original;
      return <CargoUnitsSummary ids={cargoUnitIDs} onView={visit ? () => onViewUnits(visit.reservationId) : undefined} />;
    },
  },
  {
    id: "bco",
    header: "BCO",
    cell: ({ row }) => {
      const { unit, visit } = row.original;
      const owner = visit?.units?.find((u) => u.bcoName || u.bcoEmail);
      return <NameWithEmail name={owner?.bcoName ?? unit.bcoName} email={owner?.bcoEmail ?? unit.bcoEmail} />;
    },
  },
  {
    id: "transportationCoordinator",
    header: "Transportation Coordinator",
    cell: ({ row }) => {
      const { unit, visit } = row.original;
      return (
        <NameWithEmail
          name={visit?.requestingUserName ?? unit.transopName}
          email={visit?.requestingUserEmail ?? unit.transopEmail}
        />
      );
    },
  },
  {
    id: "dateRequested",
    header: "Date Requested",
    cell: ({ row }) => <VisitRequestedTimeCell unit={row.original.unit} />,
  },
];

export const ongoingReservationColumns = (onViewUnits: (reservationId: string) => void): ColumnDef<OngoingReservationRow>[] => [
  ...reservationColumns(onViewUnits),
  {
    id: "status",
    header: () => <div className="text-center">Status</div>,
    cell: ({ row }) => <VisitStatusCell unit={row.original.unit} />,
  },
  {
    id: "recordOutcome",
    header: () => <div className="text-center">Record Outcome</div>,
    cell: ({ row }) => <OperatorOutcomeCell unit={row.original.unit} />,
    enableSorting: false,
    enableColumnFilter: false,
  },
];

// TO Completed: like Ongoing, with when it was picked up in place of Record Outcome.
export const completedReservationColumns = (onViewUnits: (reservationId: string) => void): ColumnDef<OngoingReservationRow>[] => [
  ...reservationColumns(onViewUnits),
  {
    id: "datePickedUp",
    header: "Date Picked Up",
    cell: ({ row }) => (
      <VisitPickedUpCell cargoUnitID={row.original.unit.cargoUnitID} resPickupDate={row.original.unit.resPickupDate} />
    ),
  },
  {
    id: "status",
    header: () => <div className="text-center">Status</div>,
    cell: ({ row }) => (
      <div className="text-center">
        <ReservationStatusBadge
          reservationDate={row.original.unit.reservationDate}
          reservationTime={row.original.unit.reservationTime}
          reservationStatus={row.original.unit.reservationStatus}
        />
      </div>
    ),
  },
];

export const columns = (status: string): ColumnDef<any>[] => {
  const baseColumns: ColumnDef<any>[] = [
    { accessorKey: "vesselID", header: "Vessel ID" },
    { accessorKey: "cargoUnitID", header: "Cargo Unit ID" }, 
    { accessorKey: "origin", header: "Origin" },
    { accessorKey: "bcoName", header: "BCO" },
    { accessorKey: "bcoEmail", header: "BCO Email" },
    { accessorKey: "transopName", header: "Transportation Coordinator" },
    { accessorKey: "transopEmail", header: "Transportation Coordinator Email" },
    { accessorKey: "reservationDate", header: "Date Requested" },
    { accessorKey: "reservationTime", header: "Time Requested" },
  ];



  if (status === "Modified") {
    baseColumns.push({
      accessorKey: "modifiedReservationDate",
      header: "Modified Date Requested",
    });
    baseColumns.push({
      accessorKey: "modifiedReservationTime",
      header: "Modified Time Requested",
    });
    baseColumns.push({
      accessorKey: "status",
      header: () => <div className="text-center">Status</div>,
      cell: ({ row,table }) => (
        <div className="min-w-[200px] flex space-x-4 justify-center">
          {/* Approve Button */}

          {/* Modify selection set to include modified time and date
              Modify function to pass modified time and date
  
          */}
          <Button
            variant="outline"
            className="text-green-700"
            onClick={() =>  (table.options.meta as TerminalOperatorDataTableMeta)?.updateBooking(row.original.cargoUnitID, "Pending Pick Up", row.original.modifiedReservationDate, row.original.modifiedReservationTime)} 
          >
            Approve
          </Button>
          
          {/* Deny Button */}
          <Button
            variant="destructive"
            onClick={() => (table.options.meta as TerminalOperatorDataTableMeta)?.updateBooking(row.original.cargoUnitID, "unassigned")} 
          >
            Deny
          </Button>
        </div>
      ),
    });
  }

  baseColumns.push({
    accessorKey: "flag",
    header: () => <div className="text-center">Flag</div>,
    cell: ({ row }) => {
      

     
      // Initialize flagged state from the row data; fallback to false if undefined.
            const [flagged, setFlagged] = useState<boolean>(row.original.flag || false)
      
            // Function to handle flag toggling.
            const handleFlagToggle = async () => {
              const newFlag = !flagged
              // Optimistically update the UI.
              setFlagged(newFlag)
              try {
                // Call the Amplify update method for the flag (again must always contain containerID)
                const updatedContainerStatus = await saveCargoUnit({
                  cargoUnitID: row.original.cargoUnitID,
                  flag: newFlag,
                })              

                console.log("Updated flag:", updatedContainerStatus)
              } catch (error) {
                console.error("Error updating flag:", error);
              }
            }
      
            return (
              <div className="text-center">
                <Button variant="ghost" onClick={handleFlagToggle} className="p-2">
                  <Flag className={flagged ? "text-red-600" : "text-gray-500"} />
                </Button>
              </div>
            )
    },
  });

  return baseColumns;
};
