"use client"

import { ChevronDown } from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "../ui/button"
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
import { saveCargoUnit } from "./cargo-units-client"

const STATUS_STYLES: Record<
  CargoStatus,
  { badge: string; interactive?: string }
> = {
  "On-Ship": {
    badge: "rounded-md border-slate-300 bg-slate-100 text-slate-800",
    interactive: "hover:bg-slate-200",
  },
  Discharged: {
    badge: "rounded-full border-slate-300 bg-slate-100 text-slate-800",
    interactive: "bg-slate-200",
  },
  "In-Yard": {
    badge: "rounded-md border-blue-300 bg-blue-100 text-blue-900",
    interactive: "hover:bg-blue-200",
  },
  "Undergoing Inspection": {
    badge: "rounded-md border-amber-300 bg-amber-100 text-amber-900",
    interactive: "hover:bg-amber-200",
  },
  Released: {
      badge: "rounded-full border-emerald-300 bg-emerald-100 text-emerald-900",
      interactive: "hover:bg-emerald-200"
  },
}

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

  const currentStyle = STATUS_STYLES[status]

  const statusPill = (
    <span className="inline-flex items-center gap-2">
      <span>{status}</span>
    </span>
  )

  if (isLocked) {
    return (
      <span
        className={`inline-flex items-center border px-2.5 py-1 text-xs font-medium ${currentStyle.badge}`}
      >
        {statusPill}
      </span>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={isSaving}>
        <Button
          variant="outline"
          size="sm"
          className={`gap-1.5 font-medium ${currentStyle.badge} ${
            currentStyle.interactive ?? ""
          }`}
        >
          {statusPill}
          <ChevronDown className="h-3.5 w-3.5 opacity-70" />
        </Button>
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