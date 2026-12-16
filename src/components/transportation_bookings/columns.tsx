import { ColumnDef } from "@tanstack/react-table";
import { Badge } from "../ui/badge.tsx";
import { Button } from "../ui/button.tsx";
import { useState } from "react";
import { Flag, ShieldHalf } from "lucide-react";
import { TransOpUpcomingBookings, TransOpOngoingBookings } from "../../routes/_authenticated/reservation.tsx";
//Four Imports needed for Amplify Data Queries and CRUD methods

import { TransOpDataTableMeta } from "./data-table.tsx";

import { TransOperatorCompletedBookings } from "../../routes/_authenticated/reservation.tsx"
import { saveCargoUnit } from "../cargo/cargo-units-client.tsx";
import { ReservePickupDialog } from "../reservation-cargo/reserve-pickup-dialog.tsx";
import { ReservationStatusBadge } from "../reservations/reservation-status.tsx"
import { CoordinatorModifyCell, CoordinatorStatusCell } from "../reservation-cargo/visit-cells.tsx";


export const columns = (): ColumnDef<any>[] => {
  const baseColumns: ColumnDef<TransOpUpcomingBookings>[] = [

    {
      accessorKey: "vesselID",
      header: "Vessel ID",
    },
    {
      accessorKey: "cargoUnitID", 
      header: "Cargo Unit ID",
    },
    {
      accessorKey: "origin",
      header: "Origin",
    },
    {
      accessorKey: "bcoName",
      header: "BCO",
    },
    {
      accessorKey: "bcoEmail",
      header: "BCO Email",
    },
    {
      accessorKey: "transopName",
      header: "Transportation Coordinator",
    },
    {
      accessorKey: "transopEmail",
      header: "Transportation Coordinator Email",
    },
    { accessorKey: "assignmentDate", 
      header: "Assignment Date", },
    {
      accessorKey: "status",
      header: () => <div style={{ minWidth: "50px"}}>Status</div>,
      cell: ({ row, table }) => (
        <div className="flex space-x-8 ">
          <Button 
            variant="outline" 
            className="text-green-700"
            onClick={() => (table.options.meta as TransOpDataTableMeta)?.updateTransOpBooking(row.original.cargoUnitID, "Pending Reservation")} 
          >
            Approve
          </Button>

          <Button 
            variant="destructive"
            onClick={() => (table.options.meta as TransOpDataTableMeta)?.updateTransOpBooking(row.original.cargoUnitID, "unassigned")} 
          >
              Deny
          </Button>
        </div>
      ),
      
    },
    {
      accessorKey: "contact_bco",
      header: "Contact BCO",
      cell: ({ row }) => {
        const email = row.original.bcoEmail
  
        // Option A: Anchor tag wrapping a Button
        return (
          <a
            href={`mailto:${email}?subject=Inquiry%20About%20Cargo&body=Hello%20${row.original.bcoName},`}
          >
            <Button variant="outline">Contact</Button>
          </a>
        )
      },
    },

  ];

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

          console.log("Updated container status:", updatedContainerStatus);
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


export const CompletedColumn = (): ColumnDef<any>[] => {
  const baseColumns: ColumnDef<TransOperatorCompletedBookings>[] = [
    {
      accessorKey: "vesselID",
      header: "Vessel ID",
    },
    {
      accessorKey: "cargoUnitID", 
      header: "Cargo Unit ID",
    },
    {
      accessorKey: "origin",
      header: "Origin",
    },
    {
      accessorKey: "bcoName",
      header: "BCO",
    },
    {
      accessorKey: "bcoEmail",
      header: "BCO Email",
    },
    {
      accessorKey: "transopName",
      header: "Transportation Coordinator",
    },
    {
      accessorKey: "transopEmail",
      header: "Transportation Coordinator Email",
    },
    {
      accessorKey: "reservationDate",
      header: "Reservation Date",
    },
    {
      accessorKey: "reservationTime",
      header: "Reservation Time",
    },
    {
      accessorKey: "resApprovalDate",
      header: "Reservation Approval Date",
    },
    {
      accessorKey: "reservationStatus",
      header: () => (
        <div className="min-w-[112px] text-center">Reservation Status</div>
      ),
      cell: ({ row }) => (
        <ReservationStatusBadge
          reservationDate={row.original.reservationDate}
          reservationTime={row.original.reservationTime}
          reservationStatus={row.original.reservationStatus}
        />
      ),
    },
    {
      accessorKey: "resPickupDate",
      header: "Reservation Pickup Date",
    },
    {
      accessorKey: "twicEscortRequired",
      header: () => <div>
          <abbr className="decoration-[1px] decoration-dotted underline-offset-4" title="Transportation Worker Identification Credential">TWIC</abbr>
          <svg width="0" height="0">
            <linearGradient id="shieldhalf-icon-gradient" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop stopColor="#ff6467" offset="50%" />
              <stop stopColor="#ffffff" offset="50%" />
            </linearGradient>
          </svg>
        </div>, // Includes svg gradient fill for ShieldHalf icon, left side fill is red-400
      cell: ({ row }) => {
        const required = row.original.twicEscortRequired; // Get TWIC value
        
        if (required === true) {
          return (
            <div className="min-w-[172px]">
              <Badge 
                className="border-green-100 rounded-full bg-green-50 text-green-600 hover:bg-green-50/80 gap-1"
              >
                <ShieldHalf fill="url(#shieldhalf-icon-gradient)" className="inline-block w-4 h-4 text-gray-600" />
                TWIC Escort Completed
              </Badge>
            </div>
          );
        } else {
          return (
            <span className="text-gray-400 font-semibold">&mdash;</span>
          )
        }
      },
    }
  ];
  return baseColumns;
};

export const OngoingColumn = (): ColumnDef<any>[] => {
  const baseColumns1: ColumnDef<TransOpOngoingBookings>[] = [
    { accessorKey: "vesselID", header: "Vessel ID" },
    { accessorKey: "cargoUnitID", header: "Cargo Unit ID" }, 
    { accessorKey: "origin", header: "Origin" },
    { accessorKey: "bcoName", header: "BCO" },
    { accessorKey: "bcoEmail", header: "BCO Name" },
    { accessorKey: "transopName", header: "Transportation Coordinator" },
    { accessorKey: "transopEmail", header: "Transportation Coordinator Email" },
    { accessorKey: "reservationDate", header: "Date Initiated" },
    { accessorKey: "reservationTime", header: "Time Initiated" },
    {
      accessorKey: "status",
      header: () =><div className="w-[150px] text-center">
      Reservation Status
    </div>,
      cell: ({ row, table }) => (
        <div className="w-[150px] text-center">
          <CoordinatorStatusCell
            unit={row.original}
            reserve={
              <ReservePickupDialog
                cargoUnit={row.original}
                onRequested={(details) => (table.options.meta as TransOpDataTableMeta)?.showReservationConfirmation?.(details)}
              />
            }
          />
        </div>
      ),
    
    },
    {
      accessorKey: "modifyBooking",
      header:()=><div className="text-center">Modify Reservation</div>,
      cell: ({ row }) => <CoordinatorModifyCell unit={row.original} />,
    },
    {
      accessorKey: "twicEscortRequired",
      header: () => <div>
          <abbr className="decoration-[1px] decoration-dotted underline-offset-4" title="Transportation Worker Identification Credential">TWIC</abbr>
          <svg width="0" height="0">
            <linearGradient id="shieldhalf-icon-gradient" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop stopColor="#ff6467" offset="50%" />
              <stop stopColor="#ffffff" offset="50%" />
            </linearGradient>
          </svg>
        </div>, // Includes svg gradient fill for ShieldHalf icon, left side fill is red-400
      cell: ({ row }) => {
        const required = row.original.twicEscortRequired; // Get TWIC value
        
        if (required === true) {
          return (
            <div className="min-w-[164px]">
              <Badge 
                className="border-amber-200 rounded-full bg-amber-100 text-amber-700 hover:bg-amber-100/80 gap-1"
              >
                <ShieldHalf fill="url(#shieldhalf-icon-gradient)" className="inline-block w-4 h-4 text-gray-600" />
                TWIC Escort Required
              </Badge>
            </div>
          );
        } else {
          return (
            <span className="text-gray-400 font-semibold">&mdash;</span>
          )
        }
      }
    },
    {
      accessorKey: "contact_bco",
      header:()=><div className="text-center">Contact BCO</div>,
      cell: ({ row }) => {
        const email = row.original.bcoEmail
  
        // Option A: Anchor tag wrapping a Button
        return (
          <a
            href={`mailto:${email}?subject=Inquiry%20About%20Cargo&body=Hello%20${row.original.bcoName},`}
          >
            <Button variant="outline">Contact</Button>
          </a>
        )
      },
    },
    

  ];
  baseColumns1.push({
    accessorKey: "flag",
    header: () => <div style={{ minWidth: "50x", textAlign: "center" }}>Flag</div>,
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
          <Button variant="ghost" onClick={handleFlagToggle} className="p-2">
            <Flag className={flagged ? "text-red-600" : "text-gray-400"} />
          </Button>
        )
      },
    });
return baseColumns1;
};
