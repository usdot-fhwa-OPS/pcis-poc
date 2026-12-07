import { TriangleAlert } from "lucide-react";
import { ReservationForReview } from "./reservation-manager-client";
import { equipmentLabel, formatDuration, formatReservationTime } from "./reservation-format";

// Why a request can only be denied: its units can no longer go on this visit. Nothing when there's no problem.
export function UnitProblemsNote({ reservation }: { reservation: ReservationForReview }) {
  const problems = reservation.unitProblems ?? [];
  if (problems.length === 0) return null;
  return (
    <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
      <TriangleAlert className="size-4 shrink-0 mt-0.5" />
      <div>
        {problems.map((p) => (
          <p key={p}>{p}</p>
        ))}
        <p className="mt-1">This request can only be denied. The Transportation Coordinator can request again once the cargo is theirs.</p>
      </div>
    </div>
  );
}

// What the Transportation Coordinator asked for, shown at the top of the Accept and Modify dialogs.
export function ReviewRequestSummary({ reservation }: { reservation: ReservationForReview }) {
  const first = reservation.moves[0];
  const bco =
    [...new Set(reservation.moves.map((m) => m.bcoName).filter(Boolean))].join(", ") ||
    [...new Set(reservation.describedUnits?.candidates.map((c) => c.bcoName).filter(Boolean) ?? [])].join(", ") ||
    reservation.cargoOwnerEmails.join(", ") ||
    "—";
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 rounded-lg border bg-muted/30 p-3 text-xs">
      <dt className="text-muted-foreground">Confirmation Code</dt>
      <dd className="font-mono">{reservation.confirmationCode}</dd>
      <dt className="text-muted-foreground">Requested Time</dt>
      <dd>{formatReservationTime(reservation.startAt)}</dd>
      <dt className="text-muted-foreground">Bill of Lading</dt>
      <dd>{reservation.billOfLading ?? first?.billOfLading ?? "—"}</dd>
      {reservation.describedUnits ? (
        <>
          <dt className="text-muted-foreground">Units Requested</dt>
          <dd>
            {reservation.describedUnits.quantity} (unit IDs not known)
            {reservation.describedUnits.description && (
              <span className="block mt-0.5 whitespace-pre-wrap">"{reservation.describedUnits.description}"</span>
            )}
          </dd>
        </>
      ) : (
        <>
          <dt className="text-muted-foreground">Cargo Units</dt>
          <dd>
            {reservation.moves.map((m) => (
              <span key={m.moveId} className="block">
                {m.cargoUnitID}
                {m.weight !== null && m.weight !== undefined && m.weight !== "" ? ` · ${m.weight}${m.weightUnit ? ` ${m.weightUnit}` : ""}` : ""}
                {m.yardBlock ? ` · Yard ${m.yardBlock}` : ""}
                {m.hazmatClass ? ` · Hazmat class ${m.hazmatClass}` : ""}
              </span>
            ))}
          </dd>
        </>
      )}
      <dt className="text-muted-foreground">Equipment</dt>
      <dd>{equipmentLabel(reservation)}</dd>
      <dt className="text-muted-foreground">Est. Duration</dt>
      <dd>{formatDuration(reservation.durationMins)}</dd>
      <dt className="text-muted-foreground">Transportation Coordinator</dt>
      <dd>
        {first?.transopName || reservation.requestingUserName || "—"}{" "}
        <a href={`mailto:${reservation.requestingUserEmail}`} className="text-blue-500 hover:underline break-all">
          {reservation.requestingUserEmail}
        </a>
      </dd>
      <dt className="text-muted-foreground">BCO</dt>
      <dd>{bco}</dd>
      <dt className="text-muted-foreground">TWIC</dt>
      <dd>TWIC card or TWIC escort required</dd>
    </dl>
  );
}
