import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Info, LucideTramFront, LucideTruck, LucideUsers, UserPlus, X } from "lucide-react";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { User } from "../users/columns";
import { assignBillOfLading, BillOfLading, BlAssignment, removeBillOfLadingAssignment } from "./bill-of-lading-client";
import { BlAssignmentBadge } from "./bl-assignment-badge";

// The Cognito roles that act as Transportation Coordinators, grouped as the old Assign menu did.
const TC_GROUPS = [
  { role: "Third Party Logistics Provider", label: "Third Party Logistics Providers", Icon: LucideUsers },
  { role: "Trucking Operator", label: "Trucking Operators", Icon: LucideTruck },
  { role: "Rail Operator", label: "Rail Operators", Icon: LucideTramFront },
];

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
  const [users, setUsers] = useState<User[] | null>(null);
  const [assignments, setAssignments] = useState<BlAssignment[]>(bl.assignments);
  const [picked, setPicked] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchTransportationCoordinators()
      .then((result) => !cancelled && setUsers(Array.isArray(result) ? result : []))
      .catch(() => !cancelled && setUsers([]));
    return () => {
      cancelled = true;
    };
  }, [fetchTransportationCoordinators]);

  const groups = useMemo(() => {
    // Already assigned (and not declined) TCs aren't offered again; a TC who declined can be asked again.
    const active = new Set(assignments.filter((a) => a.status !== "DECLINED").map((a) => a.email.toLowerCase()));
    const q = search.trim().toLowerCase();
    return TC_GROUPS.map((g) => ({
      ...g,
      users: (users ?? [])
        .filter((u) => u["custom:role"] === g.role && u.email && !active.has(u.email.toLowerCase()))
        .filter((u) => !q || [u.given_name, u.family_name, u.email, u["custom:organization"]].some((v) => v?.toLowerCase().includes(q)))
        .sort((a, b) => displayName(a).localeCompare(displayName(b))),
    })).filter((g) => g.users.length > 0);
  }, [users, search, assignments]);

  function toggle(email: string, on: boolean) {
    setPicked((list) => (on ? [...list, email] : list.filter((e) => e !== email)));
  }

  async function handleAssign() {
    if (picked.length === 0) return;
    setBusy("assign");
    try {
      const result = await assignBillOfLading(billOfLading, picked);
      setAssignments(result.assignments);
      setPicked([]);
      toast.success(`Bill of Lading ${billOfLading} assigned to ${picked.length} Transportation Coordinator${picked.length === 1 ? "" : "s"}`);
      await onChanged();
    } catch (error) {
      toast.error((error as Error).message || "The Bill of Lading couldn't be assigned. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  async function handleRemove(a: BlAssignment) {
    setBusy(a.email);
    try {
      const result = await removeBillOfLadingAssignment(billOfLading, a.email);
      setAssignments(result.assignments);
      toast.success(`${a.name || a.email} removed from ${billOfLading}`);
      await onChanged();
    } catch (error) {
      toast.error((error as Error).message || "The Transportation Coordinator couldn't be removed. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  const statusCounts = countBy(bl.units.map((u) => u.containerStatus));
  const onHold = bl.units.filter((u) => u.onHold).length;

  return (
    <>
      <DialogHeader className="flex flex-row items-center gap-0 min-h-[53px] p-4 border-b">
        <DialogTitle className="text-lg">Assign Bill of Lading</DialogTitle>
      </DialogHeader>
      <div className="px-4 pb-2 grid gap-5 min-h-0 overflow-y-auto">
        <div className="flex items-center gap-4">
          <span className="inline-flex shrink-0 rounded-full p-1.5 bg-blue-100">
            <UserPlus className="size-4 stroke-blue-600" />
          </span>
          <p className="text-xs leading-5 text-muted-foreground">
            Every Transportation Coordinator you assign can reserve this Bill of Lading's units once they accept. A unit can
            only be reserved once it's released and has no holds, and only by one of them.
          </p>
        </div>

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

        {assignments.length > 0 && (
          <div className="grid gap-2">
            <p className="text-sm font-semibold">Assigned</p>
            <ul className="grid gap-1.5">
              {assignments.map((a) => (
                <li key={a.email} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="truncate">{a.name || a.email}</p>
                    <p className="truncate text-xs text-gray-500">{a.email}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <BlAssignmentBadge status={a.status} />
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-red-600 hover:text-red-700"
                      disabled={busy !== null}
                      onClick={() => handleRemove(a)}
                      aria-label={`Remove ${a.name || a.email}`}
                      title="Remove. Units they already reserved stay on their reservation."
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="grid gap-2">
          <p className="text-sm font-semibold">
            Add Transportation Coordinators {assignments.length === 0 && <span className="text-red-600">*</span>}
          </p>
          <Input placeholder="Search by name, company or email" value={search} onChange={(e) => setSearch(e.target.value)} className="h-8 text-sm" />
          <div className="max-h-64 overflow-y-auto rounded-md border p-2">
            {users === null ? (
              <p className="p-1 text-xs text-muted-foreground">Loading Transportation Coordinators…</p>
            ) : groups.length === 0 ? (
              <p className="p-1 text-xs text-muted-foreground">No other Transportation Coordinators to add.</p>
            ) : (
              groups.map(({ role, label, Icon, users: list }) => (
                <div key={role} className="mb-2 last:mb-0">
                  <p className="mb-1 flex items-center gap-1.5 px-1 text-xs font-medium text-muted-foreground">
                    <Icon className="size-3.5" />
                    {label}
                  </p>
                  {list.map((u) => (
                    <label key={u.email} className="flex cursor-pointer items-start gap-2 rounded px-1 py-1 text-sm hover:bg-muted/50">
                      <Checkbox className="mt-0.5" checked={picked.includes(u.email)} onCheckedChange={(v) => toggle(u.email, v === true)} />
                      <span className="min-w-0">
                        <span className="block truncate">{displayName(u)}</span>
                        <span className="block truncate text-xs text-gray-500">{u.email}</span>
                      </span>
                    </label>
                  ))}
                </div>
              ))
            )}
          </div>
          {picked.length > 0 && (
            <p className="flex items-center gap-1.5 text-xs text-blue-700">
              <Info className="size-3.5" />
              {picked.length} selected. They'll each be asked to accept.
            </p>
          )}
        </div>
      </div>
      <DialogFooter className="mx-0 mb-0">
        <Button variant="outline" onClick={onClose} disabled={busy !== null}>
          Close
        </Button>
        <Button onClick={handleAssign} disabled={picked.length === 0 || busy !== null}>
          {busy === "assign" ? "Assigning…" : picked.length > 1 ? `Assign ${picked.length}` : "Assign"}
        </Button>
      </DialogFooter>
    </>
  );
}

function displayName(u: User) {
  const name = [u.given_name, u.family_name].filter(Boolean).join(" ");
  return u["custom:organization"] ? `${name} (${u["custom:organization"]})` : name || u.email;
}

function countBy(values: string[]) {
  return values.reduce<Record<string, number>>((acc, v) => ({ ...acc, [v]: (acc[v] ?? 0) + 1 }), {});
}

