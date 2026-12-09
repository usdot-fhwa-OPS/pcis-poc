import { useState } from "react";
import { toast } from "sonner";
import { CircleX } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { DENY_REASONS, OTHER_REASON_CODE } from "./deny-reasons";
import { denyReservation, ReservationForReview } from "./reservation-manager-client";
import { cargoUnitsLabel, formatReservationTime } from "./reservation-format";

const MAX_REASON_LENGTH = 500;

type DenyReservationDialogProps = {
  reservation: ReservationForReview | null;
  onClose: () => void;
  onDone: () => void | Promise<void>;
};

// I-4 Deny: the TO picks a reason from the list, or "Other" and types one. The cargo goes back to the TC, who sees
// the reason next to the cargo and can request another time.
export function DenyReservationDialog({ reservation, onClose, onDone }: DenyReservationDialogProps) {
  const [reasonCode, setReasonCode] = useState<string>("");
  const [reason, setReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isOther = reasonCode === OTHER_REASON_CODE;
  const listed = DENY_REASONS.find((r) => r.code === reasonCode);
  const reasonText = isOther ? reason.trim() : (listed?.label ?? "");

  function close() {
    setReasonCode("");
    setReason("");
    onClose();
  }

  async function handleDeny() {
    if (!reservation || !reasonText) return;
    setIsSubmitting(true);
    try {
      await denyReservation(reservation.reservationId, reasonText, reasonCode);
      toast.success(`Reservation ${reservation.confirmationCode} denied`);
      setReasonCode("");
      setReason("");
      await onDone();
    } catch (error) {
      toast.error((error as Error).message || "The request couldn't be denied. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog open={reservation !== null} onOpenChange={(open) => !open && close()} disablePointerDismissal>
      <DialogContent className="sm:max-w-md gap-6 p-0 text-left max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto]">
        <DialogHeader className="flex flex-row items-center gap-0 min-h-[53px] p-4 border-b">
          <DialogTitle className="text-lg">Deny Reservation Request</DialogTitle>
        </DialogHeader>
        {reservation && (
          <div className="px-4 grid gap-4 min-h-0 overflow-y-auto">
            <div className="flex items-start gap-4">
              <span className="inline-flex shrink-0 rounded-full p-3 bg-red-100">
                <CircleX className="size-6 stroke-red-600" />
              </span>
              <div>
                <p className="text-base font-semibold mb-2">
                  Deny reservation {reservation.confirmationCode} for {cargoUnitsLabel(reservation)}?
                </p>
                <p className="text-gray-600">
                  Requested for {formatReservationTime(reservation.startAt)}.{" "}
                  {reservation.unitProblems?.length
                    ? `${reservation.unitProblems.join(" ")} Choose a reason below for the Transportation Coordinator.`
                    : "The cargo goes back to the Transportation Coordinator, who can request another time."}
                </p>
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="deny-reason-code" className="text-sm font-semibold">
                Reason <span className="text-red-600">*</span>
              </Label>
              <Select value={reasonCode || undefined} onValueChange={setReasonCode}>
                <SelectTrigger id="deny-reason-code" className="w-full">
                  <SelectValue placeholder="Select a reason" />
                </SelectTrigger>
                <SelectContent>
                  {DENY_REASONS.map((r) => (
                    <SelectItem key={r.code} value={r.code}>
                      {r.label}
                    </SelectItem>
                  ))}
                  <SelectItem value={OTHER_REASON_CODE}>Other</SelectItem>
                </SelectContent>
              </Select>
              {isOther && (
                <>
                  <Textarea
                    id="deny-reason"
                    aria-label="Other reason"
                    value={reason}
                    maxLength={MAX_REASON_LENGTH}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Tell the Transportation Coordinator why, for example: crane out of service that day, please pick another time."
                    rows={3}
                  />
                  <span className="text-right text-xs text-muted-foreground">{reason.length}/{MAX_REASON_LENGTH}</span>
                </>
              )}
              <p className="text-xs text-muted-foreground">
                The Transportation Coordinator sees this reason next to the cargo, and so does anyone checking this reservation on the guest status page.
              </p>
            </div>
          </div>
        )}
        <DialogFooter className="mx-0 mb-0">
          <Button variant="outline" onClick={close} disabled={isSubmitting}>Cancel</Button>
          <Button variant="destructive" onClick={handleDeny} disabled={!reasonText || isSubmitting}>
            {isSubmitting ? "Denying…" : "Deny Request"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
