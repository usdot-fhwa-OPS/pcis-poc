import { CargoUnitsDialog, CargoUnitListRow } from "../reservation-cargo/cargo-units-dialog";
import { BillOfLading, BlUnit, unitStage } from "./bill-of-lading-client";

type BlUnitsDialogProps = {
  // The latest copy of the BL (see useOpenBl), so the list updates live; null closes it.
  bl: BillOfLading | null;
  onClose: () => void;
};

const STAGE_LABEL = { upcoming: "Ended", ongoing: "Ongoing", completed: "Picked up", other: "" } as const;

function toRow(u: BlUnit): CargoUnitListRow {
  return {
    cargoUnitID: u.cargoUnitID,
    containerStatus: u.containerStatus,
    holds: u.holds,
    yardBlock: u.yardBlock,
    weight: u.weight,
    weightUnit: u.weightUnit,
    hazmatClass: u.hazmatClass,
    reservation: u.reservedByOther
      ? { title: "", detail: "Another Transportation Coordinator" }
      : u.reservation
        ? { title: u.reservation.confirmationCode, detail: STAGE_LABEL[unitStage(u)] }
        : null,
  };
}

// Every cargo unit on a Bill of Lading (they can number 50 or more), searchable, with status, holds and reservation.
export function BlUnitsDialog({ bl, onClose }: BlUnitsDialogProps) {
  return (
    <CargoUnitsDialog
      open={bl !== null}
      title={`Cargo Units on ${bl?.billOfLading ?? "this cargo"}`}
      units={bl ? bl.units.map(toRow) : []}
      onClose={onClose}
    />
  );
}
