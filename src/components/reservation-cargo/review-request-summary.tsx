import { TriangleAlert } from "lucide-react";
import { ActiveReservation, ReservationForReview } from "./reservation-manager-client";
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

type DetailUnit = {
  cargoUnitID: string;
  weight?: string | number | null;
  weightUnit?: string | null;
  yardBlock?: string | null;
  hazmatClass?: string | null;
};

function unitLine(u: DetailUnit) {
  const weight = u.weight !== null && u.weight !== undefined && u.weight !== "" ? ` · ${u.weight}${u.weightUnit ? ` ${u.weightUnit}` : ""}` : "";
  return `${u.cargoUnitID}${weight}${u.yardBlock ? ` · Yard ${u.yardBlock}` : ""}${u.hazmatClass ? ` · Hazmat class ${u.hazmatClass}` : ""}`;
}

type ReservationDetailsProps = {
  confirmationCode: string;
  // Label and value pairs for the time(s), e.g. Requested Time, or Booked For and New Time.
  times: { label: string; value: string }[];
  billOfLading: string;
  units: DetailUnit[] | null;
  describedQuantity?: number;
  equipment: string;
  durationMins: number;
  transopName: string;
  transopEmail: string;
  bco: string;
  // Anything else worth showing, e.g. the gangs and units already assigned.
  extra?: { label: string; value: string }[];
};

// The reservation box at the top of the Terminal Operator's dialogs.
export function ReservationDetails(props: ReservationDetailsProps) {
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 rounded-lg border bg-muted/30 p-3 text-xs">
      <dt className="text-muted-foreground">Confirmation Code</dt>
      <dd className="font-mono">{props.confirmationCode}</dd>
      {props.times.map((t) => (
        <Row key={t.label} label={t.label} value={t.value} />
      ))}
      <Row label="Bill of Lading" value={props.billOfLading || "—"} />
      {props.units === null ? (
        <Row label="Units Requested" value={`${props.describedQuantity} (unit IDs not known)`} />
      ) : (
        <>
          <dt className="text-muted-foreground">Cargo Units</dt>
          <dd>
            {props.units.length === 0
              ? "—"
              : props.units.map((u) => (
                  <span key={u.cargoUnitID} className="block">
                    {unitLine(u)}
                  </span>
                ))}
          </dd>
        </>
      )}
      <Row label="Equipment" value={props.equipment || "—"} />
      <Row label="Est. Duration" value={formatDuration(props.durationMins)} />
      <dt className="text-muted-foreground">Transportation Coordinator</dt>
      <dd>
        {props.transopName || "—"}{" "}
        <a href={`mailto:${props.transopEmail}`} className="text-blue-500 hover:underline break-all">
          {props.transopEmail}
        </a>
      </dd>
      <Row label="BCO" value={props.bco || "—"} />
      {props.extra?.map((t) => (
        <Row key={t.label} label={t.label} value={t.value} />
      ))}
      <Row label="TWIC" value="TWIC card or TWIC escort required" />
    </dl>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{value}</dd>
    </>
  );
}

const uniqueJoin = (values: (string | null | undefined)[]) => [...new Set(values.filter(Boolean))].join(", ");

// What the Transportation Coordinator asked for, shown in the Accept, Modify and Deny dialogs.
export function ReviewRequestSummary({ reservation }: { reservation: ReservationForReview }) {
  const first = reservation.moves[0];
  const bco =
    uniqueJoin(reservation.moves.map((m) => m.bcoName)) ||
    uniqueJoin(reservation.describedUnits?.candidates.map((c) => c.bcoName) ?? []) ||
    reservation.cargoOwnerEmails.join(", ");
  return (
    <ReservationDetails
      confirmationCode={reservation.confirmationCode}
      times={[{ label: "Requested Time", value: formatReservationTime(reservation.startAt) }]}
      billOfLading={reservation.billOfLading ?? first?.billOfLading ?? ""}
      units={reservation.describedUnits ? null : reservation.moves}
      describedQuantity={reservation.describedUnits?.quantity}
      equipment={equipmentLabel(reservation)}
      durationMins={reservation.durationMins}
      transopName={first?.transopName || reservation.requestingUserName || ""}
      transopEmail={reservation.requestingUserEmail}
      bco={bco}
    />
  );
}

// A confirmed visit, shown in the Modification Requested dialogs and Record Outcome. With `showChange`, a waiting
// change's new time is shown under the booked time.
export function VisitSummary({ visit, showChange = false }: { visit: ActiveReservation; showChange?: boolean }) {
  const units = visit.units ?? visit.cargoUnitIDs.map((cargoUnitID) => ({ cargoUnitID }));
  const bco = uniqueJoin((visit.units ?? []).map((u) => u.bcoName)) || (visit.cargoOwnerEmails ?? []).join(", ");
  const times = [{ label: showChange && visit.changeRequest ? "Original Time" : "Booked Time", value: formatReservationTime(visit.startAt) }];
  if (showChange && visit.changeRequest) {
    times.push({
      label: "Modified Time",
      value: `${formatReservationTime(visit.changeRequest.startAt)}${visit.changeRequest.overtimeAccepted ? " (overtime accepted)" : ""}`,
    });
  }
  const extra = [];
  if (visit.gangs?.length) extra.push({ label: "Gangs", value: visit.gangs.map((g) => g.name).join(", ") });
  if (visit.equipmentUnits?.length) extra.push({ label: "Units", value: visit.equipmentUnits.map((u) => u.name).join(", ") });
  return (
    <ReservationDetails
      confirmationCode={visit.confirmationCode}
      times={times}
      billOfLading={visit.billOfLading ?? ""}
      units={units}
      equipment={(visit.equipment ?? []).map((e) => e.label).join(", ")}
      durationMins={visit.durationMins}
      transopName={visit.changeRequest?.requestedByName || visit.requestingUserName || ""}
      transopEmail={visit.requestingUserEmail}
      bco={bco}
      extra={extra}
    />
  );
}
