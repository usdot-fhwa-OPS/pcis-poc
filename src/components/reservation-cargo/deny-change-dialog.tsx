import { useState } from "react";
import { toast } from "sonner";
import { CircleX } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { DENY_REASONS, OTHER_REASON_CODE } from "./deny-reasons";
import { ActiveReservation, reviewReservationChange } from "./reservation-manager-client";
import { formatReservationTime } from "./reservation-format";
import { VisitSummary } from "./review-request-summary";

const MAX_REASON_LENGTH = 500;

type DenyChangeDialogProps = {
  visit: ActiveReservation | null;
  onClose: () => void;
  onDone: () => void | Promise<void>;
};

// I-7 Deny: the visit keeps its original time. Like denying a request, the TO picks a reason from the list, or
// "Other" and types one; the Transportation Coordinator sees the reason.
export function DenyChangeDialog({ visit, onClose, onDone }: DenyChangeDialogProps) {
  const [reasonCode, setReasonCode] = useState<string>("");
  const [reason, setReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isOther = reasonCode === OTHER_REASON_CODE;
  const listed = DENY_REASONS.find((r) => r.code === reasonCode);
  const reasonText = isOther ? reason.trim() : (listed?.label ?? "");
  const change = visit?.changeRequest;

  function close() {
    setReasonCode("");
    setReason("");
    onClose();
  }

  async function handleDeny() {
    if (!visit || !reasonText) return;
    setIsSubmitting(true);
    try {
      await reviewReservationChange({ reservationId: visit.reservationId, decision: "DECLINE", note: reasonText, reasonCode });
      toast.success(`Modification to ${visit.confirmationCode} denied; the original time stands`);
      setReasonCode("");
      setReason("");
      await onDone();
    } catch (error) {
      toast.error((error as Error).message || "The modification couldn't be denied. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog open={visit !== null} onOpenChange={(open) => !open && close()} disablePointerDismissal>
      <DialogContent className="sm:max-w-md gap-6 p-0 text-left max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto]">
        <DialogHeader className="flex flex-row items-center gap-0 min-h-[53px] p-4 border-b">
          <DialogTitle className="text-lg">Deny Modification Request</DialogTitle>
        </DialogHeader>
        {visit && change && (
          <div className="px-4 grid gap-4 min-h-0 overflow-y-auto">
            <div className="flex items-center gap-4">
              <span className="inline-flex shrink-0 rounded-full p-3 bg-red-100">
                <CircleX className="size-6 stroke-red-600" />
              </span>
              <div className="text-xs leading-5 text-muted-foreground">
                <p className="font-semibold text-gray-900">
                  Deny the move of reservation {visit.confirmationCode} to {formatReservationTime(change.startAt)}?
                </p>
                <p>It stays booked for {formatReservationTime(visit.startAt)}.</p>
              </div>
            </div>
            <VisitSummary visit={visit} showChange />
            <div className="grid gap-2 pb-2">
              <Label htmlFor="deny-change-reason-code" className="text-sm font-semibold">
                Reason <span className="text-red-600">*</span>
              </Label>
              <Select value={reasonCode || undefined} onValueChange={setReasonCode}>
                <SelectTrigger id="deny-change-reason-code" className="w-full focus:ring-0 focus-visible:ring-0">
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
                    id="deny-change-reason"
                    aria-label="Other reason"
                    value={reason}
                    maxLength={MAX_REASON_LENGTH}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Tell the Transportation Coordinator why, for example: no forklift free then, keep the original time."
                    rows={3}
                  />
                  <span className="text-right text-xs text-muted-foreground">{reason.length}/{MAX_REASON_LENGTH}</span>
                </>
              )}
            </div>
          </div>
        )}
        <DialogFooter className="mx-0 mb-0">
          <Button variant="outline" onClick={close} disabled={isSubmitting}>Cancel</Button>
          <Button variant="destructive" onClick={handleDeny} disabled={!reasonText || isSubmitting}>
            {isSubmitting ? "Denying…" : "Deny Modification"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
