import { Clock } from "lucide-react";
import { Badge } from "../ui/badge";
import { cn } from "../../lib/utils";
import type { ActiveReservation } from "./reservation-manager-client";
import type { Viewer } from "./active-reservations-context";
import { formatReservationTime } from "./reservation-format";

const COLORS = {
  pending: "bg-blue-50 hover:bg-blue-50/80 text-blue-700",
  progress: "bg-indigo-50 hover:bg-indigo-50/80 text-indigo-700",
  attention: "border-amber-200 bg-amber-100 text-amber-700 hover:bg-amber-100/80",
};

// A visit's state for the Ongoing tables. Pending Pick Up until the slot starts, then In Progress (set on the server
// every minute); once the slot is over, "Requires Outcome" for the Terminal Operator. A Transportation Coordinator's
// change waiting for review shows as Change Requested; the original booking stands meanwhile.
function visitStatusLabel(visit: ActiveReservation, viewer: Viewer) {
  if (visit.changeRequest) return "Change Requested";
  if (visit.requiresOutcome) return viewer === "TERMINAL_OPERATOR" ? "Requires Outcome" : "Awaiting Outcome";
  if (visit.status === "IN_PROGRESS") return "In Progress";
  return "Pending Pick Up";
}

export function VisitStatusBadge({ visit, viewer }: { visit: ActiveReservation; viewer: Viewer }) {
  const label = visitStatusLabel(visit, viewer);
  const color =
    label === "Pending Pick Up" ? COLORS.pending : label === "In Progress" ? COLORS.progress : COLORS.attention;
  const decision = visit.lastChangeDecision;
  // A TC's modification that was answered stays on record under the status (the visit is back to Pending Pick Up).
  const accepted = decision?.decision === "ACCEPT" && !visit.changeRequest;
  const declined = decision?.decision === "DECLINE" && !visit.changeRequest;
  return (
    <div className="grid min-w-[150px] justify-items-center gap-2 text-center">
      <Badge className={cn("gap-1 whitespace-normal rounded-full border-transparent", color)}>
        {(label === "Requires Outcome" || label === "Awaiting Outcome") && <Clock className="h-4 w-4" />}
        {label}
      </Badge>
      {visit.overtimeAccepted && (
        <Badge className="rounded-full border-transparent bg-purple-50 text-purple-700 hover:bg-purple-50/80">Overtime</Badge>
      )}
      {visit.changeRequest && (
        <span className="max-w-64 text-xs text-muted-foreground">
          Asked for {formatReservationTime(visit.changeRequest.startAt)}
          {visit.changeRequest.overtimeAccepted ? " (overtime)" : ""}
        </span>
      )}
      {accepted && (
        <span className="max-w-64 text-xs text-muted-foreground">
          Modification accepted
          {decision?.previousStartAt ? ` (was ${formatReservationTime(decision.previousStartAt)})` : ""}
        </span>
      )}
      {declined && (
        <span className="max-w-64 text-xs text-red-700">
          Modification declined
          {decision?.requested?.startAt ? ` (asked for ${formatReservationTime(decision.requested.startAt)})` : ""}
          {decision?.note ? `: ${decision.note}` : ""}
        </span>
      )}
    </div>
  );
}

const CLOSED_WORDS: Record<string, string> = { DENIED: "Denied", CANCELLED: "Cancelled", NO_SHOW: "No Show" };

// Why the last visit for this unit ended (deny reason, or the cancel / no-show note), shown to the TC next to Reserve.
export function VisitClosedNote({ visit }: { visit: ActiveReservation }) {
  const note = visit.closedNote;
  if (!note) return null;
  const who = note.byRole === "TRANSPORTATION_COORDINATOR" ? " by you" : note.byRole === "TERMINAL_OPERATOR" ? " by the terminal" : "";
  return (
    <p className="mt-1 max-w-[220px] text-xs leading-4 text-red-700">
      {visit.confirmationCode} {CLOSED_WORDS[note.status] ?? note.status}
      {who}
      {note.note ? `: ${note.note}` : "."}
    </p>
  );
}
