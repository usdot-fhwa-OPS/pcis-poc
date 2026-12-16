import { CargoStatus } from "./cargo-availability"

// Cargo Status and Holds badges look like the Reservation Status badges in the Ongoing tables
// (reservation-cargo/visit-status.tsx): the default Badge (shadow, semibold), fully rounded, no border, and a pale
// fill with darker text. Put the color after BADGE_SHAPE in cn() so a color's own border (amber) wins.
export const BADGE_SHAPE = "rounded-full border-transparent whitespace-nowrap"

export const CARGO_STATUS_COLORS: Record<CargoStatus, string> = {
  "On-Ship": "bg-gray-50 hover:bg-gray-50/80 text-gray-700",
  Discharged: "bg-gray-50 hover:bg-gray-50/80 text-gray-700",
  "In-Yard": "bg-blue-50 hover:bg-blue-50/80 text-blue-700",
  "Undergoing Inspection": "border-amber-200 bg-amber-100 hover:bg-amber-100/80 text-amber-700",
  Released: "bg-green-50 hover:bg-green-50/80 text-green-600",
}

export const HOLD_COLORS = {
  cleared: "bg-green-50 hover:bg-green-50/80 text-green-600",
  active: "bg-gray-50 hover:bg-gray-50/80 text-gray-700",
}
