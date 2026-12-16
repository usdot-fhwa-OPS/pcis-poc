"use client"

import { Badge } from "../ui/badge"
import { cn } from "../../lib/utils"
import { toCargoStatus } from "../cargo/cargo-availability"
import { BADGE_SHAPE, CARGO_STATUS_COLORS } from "../cargo/cargo-badge-styles"

interface CargoStatusBadgeProps {
  status?: string | null
}

export function CargoStatusBadge({ status }: CargoStatusBadgeProps) {
  const resolved = toCargoStatus(status)
  return <Badge className={cn("shrink-0", BADGE_SHAPE, CARGO_STATUS_COLORS[resolved])}>{resolved}</Badge>
}