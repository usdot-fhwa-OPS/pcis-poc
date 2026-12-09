"use client"

import { Badge } from "../ui/badge"
import { CargoStatus, toCargoStatus } from "../cargo/cargo-availability"

const BADGE_STYLES: Record<CargoStatus, { badge: string }> = {
  "On-Ship": {
    badge: "border-slate-300 bg-slate-100 text-slate-800",
  },
  Discharged: {
    badge: "border-slate-300 bg-slate-100 text-slate-800",
    },
  "In-Yard": {
      badge: "border-blue-300 bg-blue-100 text-blue-900",
    },
  "Undergoing Inspection": {
      badge: "border-amber-300 bg-amber-100 text-amber-900",
    },
  Released: {
    badge: "border-emerald-300 bg-emerald-100 text-emerald-900",
  },
}

interface CargoStatusBadgeProps {
  status?: string | null
}

export function CargoStatusBadge({ status }: CargoStatusBadgeProps) {
  const resolved = toCargoStatus(status)
  const style = BADGE_STYLES[resolved]

  return (
    <Badge variant="outline" className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 ${style.badge}`}>
      {resolved}
    </Badge>
  )
}