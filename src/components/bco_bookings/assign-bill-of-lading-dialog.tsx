import { Dialog, DialogContent } from "../ui/dialog";
import { User } from "../users/columns";
import { assignBillOfLading, BillOfLading, removeBillOfLadingAssignment } from "./bill-of-lading-client";
import { AssignCoordinatorsForm } from "./assign-coordinators-form";

type AssignBillOfLadingDialogProps = {
  bl: BillOfLading | null;
  fetchTransportationCoordinators: () => Promise<User[] | undefined>;
  onClose: () => void;
  // Reload the list; the dialog stays open so the BCO sees the result.
  onChanged: () => void | Promise<void>;
};

// The BCO assigns a whole Bill of Lading to one or more Transportation Coordinators, whatever the cargo's status.
// Each TC accepts or declines once; those who accept reserve the units that are released and hold-free.
export function AssignBillOfLadingDialog({ bl, fetchTransportationCoordinators, onClose, onChanged }: AssignBillOfLadingDialogProps) {
  return (
    <Dialog open={bl !== null} onOpenChange={(open) => !open && onClose()} disablePointerDismissal>
      <DialogContent className="sm:max-w-lg gap-6 p-0 text-left max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto]">
        {bl?.billOfLading && (
          <AssignForm
            key={bl.billOfLading}
            bl={bl}
            fetchTransportationCoordinators={fetchTransportationCoordinators}
            onClose={onClose}
            onChanged={onChanged}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AssignForm({ bl, fetchTransportationCoordinators, onClose, onChanged }: { bl: BillOfLading } & Omit<AssignBillOfLadingDialogProps, "bl">) {
  const billOfLading = bl.billOfLading!;
  const statusCounts = countBy(bl.units.map((u) => u.containerStatus));
  const onHold = bl.units.filter((u) => u.onHold).length;

  return (
    <AssignCoordinatorsForm
      title="Assign Bill of Lading"
      intro="Every Transportation Coordinator you assign can reserve this Bill of Lading's units once they accept. A unit can only be reserved once it's released and has no holds, and only by one of them."
      details={
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 rounded-lg border bg-muted/30 p-3 text-xs">
          <dt className="text-muted-foreground">Bill of Lading</dt>
          <dd className="font-mono">{billOfLading}</dd>
          <dt className="text-muted-foreground">Terminal</dt>
          <dd>{bl.terminals.map((t) => t.name).join(", ") || "—"}</dd>
          <dt className="text-muted-foreground">Cargo Units</dt>
          <dd>
            {bl.units.length} ({bl.units.filter((u) => u.containerStatus === "Released" && !u.onHold).length} ready to reserve)
          </dd>
          <dt className="text-muted-foreground">Cargo Status</dt>
          <dd>{Object.entries(statusCounts).map(([s, n]) => `${s} (${n})`).join(", ")}</dd>
          <dt className="text-muted-foreground">Holds</dt>
          <dd>{onHold ? `${onHold} unit${onHold === 1 ? "" : "s"} on hold` : "None"}</dd>
          <dt className="text-muted-foreground">Est. Arrival</dt>
          <dd>{bl.arrivalDate ?? "—"}</dd>
        </dl>
      }
      initialAssignments={bl.assignments}
      assign={async (emails) => (await assignBillOfLading(billOfLading, emails)).assignments}
      remove={async (email) => (await removeBillOfLadingAssignment(billOfLading, email)).assignments}
      subject={`Bill of Lading ${billOfLading}`}
      removeHint="Remove. Units they already reserved stay on their reservation."
      fetchTransportationCoordinators={fetchTransportationCoordinators}
      onClose={onClose}
      onChanged={onChanged}
    />
  );
}

function countBy(values: string[]) {
  return values.reduce<Record<string, number>>((acc, v) => ({ ...acc, [v]: (acc[v] ?? 0) + 1 }), {});
}
