import { useState } from "react";
import { toast } from "sonner";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Label } from "../ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { Textarea } from "../ui/textarea";
import { Badge } from "../ui/badge";
import { useActiveReservations } from "./active-reservations-context";
import { ActiveReservation, reviewReservationChange } from "./reservation-manager-client";
import { formatReservationTime } from "./reservation-format";

const MAX_NOTE_LENGTH = 500;

// I-7: reschedules and overtime requests Transportation Coordinators sent for their confirmed visits. Accept moves
// the visit to the new time; Decline keeps the original booking. Reads the visits loaded by ActiveReservationsProvider.
export function ChangeRequestQueue() {
  const ctx = useActiveReservations();
  const [busyId, setBusyId] = useState<string>();
  const [declining, setDeclining] = useState<ActiveReservation | null>(null);
  const waiting = (ctx?.items ?? []).filter((v) => v.changeRequest);

  async function decide(visit: ActiveReservation, decision: "ACCEPT" | "DECLINE", note?: string) {
    setBusyId(visit.reservationId);
    try {
      await reviewReservationChange({ reservationId: visit.reservationId, decision, note });
      toast.success(
        decision === "ACCEPT"
          ? `Reservation ${visit.confirmationCode} moved to ${formatReservationTime(visit.changeRequest!.startAt)}`
          : `Change to ${visit.confirmationCode} declined; the original time stands`
      );
      setDeclining(null);
      await ctx?.refresh();
    } catch (error) {
      toast.error((error as Error).message || "The change couldn't be saved. Please try again.");
    } finally {
      setBusyId(undefined);
    }
  }

  if (!ctx?.loaded) return <p className="mb-2 text-sm text-gray-500">Loading change requests…</p>;

  return (
    <>
      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Confirmation Code</TableHead>
              <TableHead>Cargo Units</TableHead>
              <TableHead>Transportation Coordinator</TableHead>
              <TableHead>Booked For</TableHead>
              <TableHead>Asked For</TableHead>
              <TableHead>Note</TableHead>
              <TableHead className="text-center">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {waiting.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="h-16 text-center text-muted-foreground">
                  No changes waiting for review.
                </TableCell>
              </TableRow>
            ) : (
              waiting.map((visit) => {
                const change = visit.changeRequest!;
                return (
                  <TableRow key={visit.reservationId}>
                    <TableCell className="font-medium">{visit.confirmationCode}</TableCell>
                    <TableCell>{visit.cargoUnitIDs.join(", ")}</TableCell>
                    <TableCell>{change.requestedByName || visit.requestingUserName || visit.requestingUserEmail}</TableCell>
                    <TableCell>{formatReservationTime(visit.startAt)}</TableCell>
                    <TableCell>
                      <div className="grid gap-1">
                        <span>{formatReservationTime(change.startAt)}</span>
                        {change.overtimeAccepted && (
                          <Badge className="w-fit rounded-full border-transparent bg-purple-50 text-purple-700 hover:bg-purple-50/80">
                            Overtime accepted
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[240px] whitespace-normal text-sm">{change.note || "—"}</TableCell>
                    <TableCell>
                      <div className="flex justify-center gap-2">
                        <Button
                          size="sm"
                          className="bg-green-600 hover:bg-green-600/90"
                          disabled={busyId === visit.reservationId}
                          onClick={() => decide(visit, "ACCEPT")}
                        >
                          Accept
                        </Button>
                        <Button size="sm" variant="outline" disabled={busyId === visit.reservationId} onClick={() => setDeclining(visit)}>
                          Decline
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
      <DeclineChangeDialog
        visit={declining}
        busy={Boolean(declining && busyId === declining.reservationId)}
        onClose={() => setDeclining(null)}
        onDecline={(note) => declining && decide(declining, "DECLINE", note)}
      />
    </>
  );
}

function DeclineChangeDialog({
  visit,
  busy,
  onClose,
  onDecline,
}: {
  visit: ActiveReservation | null;
  busy: boolean;
  onClose: () => void;
  onDecline: (note?: string) => void;
}) {
  const [note, setNote] = useState("");
  return (
    <Dialog
      open={visit !== null}
      onOpenChange={(open) => {
        if (!open) {
          setNote("");
          onClose();
        }
      }}
      disablePointerDismissal
    >
      <DialogContent className="sm:max-w-md text-left">
        <DialogHeader>
          <DialogTitle className="text-lg">Decline Change</DialogTitle>
          <DialogDescription className="text-xs leading-5">
            {visit && (
              <>
                {visit.confirmationCode} stays booked for {formatReservationTime(visit.startAt)}. The Transportation Coordinator sees
                your note.
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="decline-note" className="text-sm font-semibold">Note</Label>
          <Textarea
            id="decline-note"
            value={note}
            maxLength={MAX_NOTE_LENGTH}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            placeholder="Optional: for example, no forklift free then. Keep the original time or call us."
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="destructive" onClick={() => onDecline(note.trim() || undefined)} disabled={busy}>
            {busy ? "Declining…" : "Decline Change"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
