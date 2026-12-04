"use client"

import { Badge } from "../ui/badge"
import { CargoHolds, normalizeHolds } from "./cargo-availability"

interface HoldsBadgesProps {
  holds?: CargoHolds | null
}

export function HoldsBadges({ holds }: HoldsBadgesProps) {
  const activeHolds = normalizeHolds(holds)

  if (activeHolds.length === 0) {
    return (
      <Badge
        variant="outline"
        className="border-emerald-200 rounded-full bg-emerald-50 text-emerald-700"
      >
        Cleared
      </Badge>
    )
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {activeHolds.map((hold) => (
        <Badge
          key={hold}
          variant="outline"
          className="border-slate-300 rounded-full bg-slate-100 text-slate-800"
        >
          {hold}
        </Badge>
      ))}
    </div>
  )
}