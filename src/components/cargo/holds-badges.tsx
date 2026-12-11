"use client"

import { cn } from "../../lib/utils"
import { Badge } from "../ui/badge"
import { CargoHolds, holdLabel, normalizeHolds } from "./cargo-availability"
import { BADGE_SHAPE, HOLD_COLORS } from "./cargo-badge-styles"

interface HoldsBadgesProps {
  holds?: CargoHolds | null
}

export function HoldsBadges({ holds }: HoldsBadgesProps) {
  const activeHolds = normalizeHolds(holds)

  if (activeHolds.length === 0) {
    return <Badge className={cn(BADGE_SHAPE, HOLD_COLORS.cleared)}>Cleared</Badge>
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {activeHolds.map((hold) => (
        <Badge key={hold} className={cn(BADGE_SHAPE, HOLD_COLORS.active)}>
          {holdLabel(hold)}
        </Badge>
      ))}
    </div>
  )
}