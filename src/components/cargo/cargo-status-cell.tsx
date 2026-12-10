"use client"

import { ChevronDown } from "lucide-react"
import { useEffect, useState } from "react"
import { cn } from "../../lib/utils"
import { Badge, badgeVariants } from "../ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu"
import {
  CARGO_STATUS_STEPS,
  CargoStatus,
  toCargoStatus,
} from "./cargo-availability"
import { BADGE_SHAPE, CARGO_STATUS_COLORS } from "./cargo-badge-styles"
import { saveCargoUnit } from "./cargo-units-client"

interface CargoStatusCellProps {
  cargoUnitID: string
  initialStatus?: string | null
  readOnly?: boolean
  onStatusChange?: (cargoUnitID: string, newStatus: CargoStatus) => void
}

export function CargoStatusCell({
  cargoUnitID,
  initialStatus,
  readOnly = false,
  onStatusChange,
}: CargoStatusCellProps) {
  const [status, setStatus] = useState<CargoStatus>(
    toCargoStatus(initialStatus)
  )
  const [isSaving, setIsSaving] = useState(false)

  useEffect(() => {
    setStatus(toCargoStatus(initialStatus))
  }, [initialStatus])

  const LOCKED_STATUSES: CargoStatus[] = ["Discharged", "Released"]

  const isLocked = readOnly || LOCKED_STATUSES.includes(status)

  const handleStatusChange = async (val: string) => {
    const nextStatus = toCargoStatus(val)
    if (isLocked || isSaving || nextStatus === status) return

    const previousStatus = status
    setStatus(nextStatus)
    setIsSaving(true)

    try {
      await saveCargoUnit({
        cargoUnitID,
        containerStatus: nextStatus,
      })
      onStatusChange?.(cargoUnitID, nextStatus)
    } catch (error) {
      console.error("Error updating container status:", error)
      setStatus(previousStatus)
    } finally {
      setIsSaving(false)
    }
  }

  const color = CARGO_STATUS_COLORS[status]

  if (isLocked) {
    return <Badge className={cn(BADGE_SHAPE, color)}>{status}</Badge>
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={isSaving}>
        <button
          type="button"
          className={cn(badgeVariants(), BADGE_SHAPE, color, "gap-1 cursor-pointer disabled:cursor-default disabled:opacity-60")}
        >
          {status}
          <ChevronDown className="h-3.5 w-3.5 opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-56">
        <DropdownMenuLabel>Cargo Status</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup
          value={status}
          onValueChange={handleStatusChange}
        >
          {CARGO_STATUS_STEPS.map((step) => (
            <DropdownMenuRadioItem key={step} value={step}>
              <span className="inline-flex items-center gap-2">{step}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}