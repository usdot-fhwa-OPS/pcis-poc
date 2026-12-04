"use client"

import { Badge } from "../ui/badge"
import { CargoStatus, toCargoStatus } from "../cargo/cargo-availability"

const BADGE_STYLES: Record<CargoStatus, { badge: string; dot: string }> = {
  "On-Ship": {
    badge: "border-slate-300 bg-slate-100 text-slate-800",
    dot: "bg-slate-500",
  },
  Discharged: {
    badge: "border-slate-300 bg-slate-100 text-slate-800",
    dot: "bg-slate-500",
  },
  Released: {
    badge: "border-emerald-300 bg-emerald-100 text-emerald-900",
    dot: "bg-emerald-600",
  },
}

interface CargoStatusBadgeProps {
  status?: string | null
}

export function CargoStatusBadge({ status }: CargoStatusBadgeProps) {
  const resolved = toCargoStatus(status)
  const style = BADGE_STYLES[resolved]

  return (
    <Badge variant="outline" className={`gap-2 rounded-full ${style.badge}`}>
      <span className={`h-2 w-2 rounded-full ${style.dot}`} />
      {resolved}
    </Badge>
  )
}