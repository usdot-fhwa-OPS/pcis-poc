import { format } from "date-fns";
import type { EquipmentUnitOption, ReservationForReview } from "./reservation-manager-client";

// "45 Minutes", "1 Hour", "2.5 Hours"
export function formatDuration(minutes: number) {
  if (minutes < 60) return `${minutes} Minutes`;
  const hours = Number((minutes / 60).toFixed(2));
  return `${hours} ${hours === 1 ? "Hour" : "Hours"}`;
}

// "Fri, 4/24/2026, 12:00 PM" (dates always show the day of week)
export function formatReservationTime(value: Date | string) {
  return format(typeof value === "string" ? new Date(value) : value, "EEE, M/d/yyyy, h:mm a");
}

// "HLCU-1, HLCU-2", or "3 units on BL X (not yet picked)" for a "Describe units" request.
export function cargoUnitsLabel(reservation: ReservationForReview) {
  if (reservation.describedUnits) {
    const { quantity } = reservation.describedUnits;
    return `${quantity} unit${quantity === 1 ? "" : "s"} on BL ${reservation.describedUnits.billOfLading} (not yet picked)`;
  }
  return reservation.moves.map((m) => m.cargoUnitID).join(", ");
}

export function equipmentLabel(reservation: ReservationForReview) {
  return reservation.equipment.map((e) => e.label).join(", ");
}

// Every equipment type has at least one picked unit, and every picked unit is of one of those types.
export function unitsCoverEquipment(units: EquipmentUnitOption[], unitIds: string[], equipmentTypes: string[]) {
  const picked = units.filter((u) => unitIds.includes(u.unitId));
  return (
    equipmentTypes.length > 0 &&
    picked.length === unitIds.length &&
    picked.every((u) => equipmentTypes.includes(u.equipmentType)) &&
    equipmentTypes.every((t) => picked.some((u) => u.equipmentType === t))
  );
}
