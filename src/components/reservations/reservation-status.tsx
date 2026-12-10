import { Badge } from "../ui/badge.tsx";
import { addHours, isAfter, isValid, parse } from "date-fns";
import { Clock } from "lucide-react";
import { cn } from "../../lib/utils.ts";

const OUTCOMES = ["Pending Pick Up", "Picked Up", "Late for Pick Up", "No Show", "Modified"] as const;
const RECORDED_OUTCOMES = new Set<string>(OUTCOMES);

export function hasReservationWindowEnded(
  reservationDate?: string,
  reservationTime?: string,
  reservationStatus?: string,
): boolean {
  if (!reservationDate || !reservationTime) return false;
  if (reservationStatus && RECORDED_OUTCOMES.has(reservationStatus)) return false;

  const parts = reservationTime.split("-");
  const isRange = parts.length > 1;
  const timePart = parts[parts.length - 1].trim();

  const parsed = parse(
    `${reservationDate.trim()} ${timePart}`,
    "MM/dd/yyyy hh:mm a",
    new Date(),
  );
  if (!isValid(parsed)) return false;

  const windowEnd = isRange ? parsed : addHours(parsed, 1);
  return isAfter(new Date(), windowEnd);
}


const STATUS_COLORS: Record<string, string> = {
  "Late for Pick Up": "bg-red-100 hover:bg-red-100/80 text-red-700",
  "No Show": "bg-red-100 hover:bg-red-100/80 text-red-700",
  "Picked Up": "bg-green-50 hover:bg-green-50/80 text-green-600",
  "Pending Pick Up": "bg-blue-50 hover:bg-blue-50/80 text-blue-700"
};

const DEFAULT_STATUS_COLOR = "bg-gray-50 hover:bg-gray-50/80 text-gray-700";

export function ReservationStatusBadge({
  reservationDate,
  reservationTime,
  reservationStatus,
}: {
  reservationDate?: string;
  reservationTime?: string;
  reservationStatus?: string;
}) {
  const needsOutcome = hasReservationWindowEnded(
    reservationDate,
    reservationTime,
    reservationStatus,
  );

  return (
    <div className="min-w-[150px] text-center">
      {needsOutcome ? (
        <Badge className="gap-1 rounded-full border-amber-200 bg-amber-100 text-amber-700 hover:bg-amber-100/80">
          <Clock className="inline-block h-4 w-4 text-amber-700" />
          Needs Outcome
        </Badge>
      ) : (
        <Badge
          className={cn(
            "whitespace-normal break-words rounded-full border-transparent",
            STATUS_COLORS[reservationStatus ?? ""] ?? DEFAULT_STATUS_COLOR, 
          )}
        >
          {reservationStatus}
        </Badge>
      )}
    </div>
  );
}
