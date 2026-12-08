import { Checkbox } from "../ui/checkbox";
import { EquipmentUnitOption } from "./reservation-manager-client";

type EquipmentUnitSelectProps = {
  units: EquipmentUnitOption[];
  // The visit's equipment types: only their units are listed.
  equipmentTypes: string[];
  labelFor: (equipmentType: string) => string;
  value: string[];
  onChange: (unitIds: string[]) => void;
  // Units with an outage during the visit: unitId -> reason and time. They can't be picked.
  offlineUnits?: Record<string, string>;
};

// What the TO actually assigns when they pick equipment: one or more of the terminal's units of that type
// (Capacity > Equipment), e.g. "Forklift 1" and "Forklift 2". Works like the Gangs list.
export function EquipmentUnitSelect({ units, equipmentTypes, labelFor, value, onChange, offlineUnits = {} }: EquipmentUnitSelectProps) {
  if (equipmentTypes.length === 0) {
    return <p className="text-xs text-muted-foreground">Choose the equipment first.</p>;
  }
  const matching = units.filter((u) => equipmentTypes.includes(u.equipmentType));
  const unavailable = (u: EquipmentUnitOption) => (!u.inService ? "Out of service" : offlineUnits[u.unitId] ? `Offline: ${offlineUnits[u.unitId]}` : null);
  const missingTypes = equipmentTypes.filter((t) => !matching.some((u) => u.equipmentType === t && !unavailable(u)));
  const ordered = [...matching.filter((u) => !unavailable(u)), ...matching.filter(unavailable)];
  const showType = equipmentTypes.length > 1;

  function toggle(unitId: string, checked: boolean) {
    onChange(checked ? [...value.filter((id) => id !== unitId), unitId] : value.filter((id) => id !== unitId));
  }

  return (
    <div className="grid gap-1">
      {ordered.length > 0 && (
        <div className="grid gap-1 rounded-md border p-2 max-h-40 overflow-y-auto">
          {ordered.map((u) => {
            const reason = unavailable(u);
            return (
              <label key={u.unitId} className={`flex items-start gap-2 px-1 py-0.5 text-sm ${reason ? "opacity-60" : "cursor-pointer"}`}>
                <Checkbox
                  className="mt-0.5"
                  checked={!reason && value.includes(u.unitId)}
                  disabled={Boolean(reason)}
                  onCheckedChange={(v) => toggle(u.unitId, v === true)}
                />
                <span className="grid">
                  <span>
                    {u.name}
                    {showType && <span className="ml-2 text-xs text-muted-foreground">{labelFor(u.equipmentType)}</span>}
                  </span>
                  {reason && <span className="text-xs text-amber-700">{reason}</span>}
                </span>
              </label>
            );
          })}
        </div>
      )}
      {missingTypes.length > 0 && (
        <p className="text-xs text-red-600">
          No {missingTypes.map(labelFor).join(" or ")} units are available for this visit. Add one, or bring one back into service, on
          the Capacity page.
        </p>
      )}
    </div>
  );
}
