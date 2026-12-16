import { Checkbox } from "../ui/checkbox";
import { GangOption } from "./reservation-manager-client";

type GangMultiSelectProps = {
  gangs: GangOption[];
  // The visit's equipment types: gangs that list one of them are shown first (a hint only, never a rule).
  equipmentTypes: string[];
  value: string[];
  onChange: (gangIds: string[]) => void;
  // Gangs with an outage during the visit: gangId -> reason and time. They can't be picked.
  offlineGangs?: Record<string, string>;
};

// One or more gangs for the whole visit (stakeholder decision, Dec 2026; it used to be one gang per cargo unit).
export function GangMultiSelect({ gangs, equipmentTypes, value, onChange, offlineGangs = {} }: GangMultiSelectProps) {
  if (gangs.length === 0) {
    return <p className="text-xs text-red-600">No gangs are set up for this terminal. Add them on the Capacity page.</p>;
  }
  const isSuggested = (g: GangOption) => g.equipmentTypes.some((t) => equipmentTypes.includes(t));
  const online = gangs.filter((g) => !offlineGangs[g.gangId]);
  const ordered = [
    ...online.filter(isSuggested),
    ...online.filter((g) => !isSuggested(g)),
    ...gangs.filter((g) => offlineGangs[g.gangId]),
  ];

  function toggle(gangId: string, checked: boolean) {
    onChange(checked ? [...value.filter((id) => id !== gangId), gangId] : value.filter((id) => id !== gangId));
  }

  return (
    <div className="grid gap-1 rounded-md border p-2 max-h-40 overflow-y-auto">
      {ordered.map((g) => {
        const offline = offlineGangs[g.gangId];
        return (
          <label key={g.gangId} className={`flex items-start gap-2 px-1 py-0.5 text-sm ${offline ? "opacity-60" : "cursor-pointer"}`}>
            <Checkbox
              className="mt-0.5"
              checked={!offline && value.includes(g.gangId)}
              disabled={Boolean(offline)}
              onCheckedChange={(v) => toggle(g.gangId, v === true)}
            />
            <span className="grid">
              <span>
                {g.name}
                {!offline && isSuggested(g) && <span className="ml-2 text-xs text-muted-foreground">works this equipment</span>}
              </span>
              {offline && <span className="text-xs text-amber-700">Offline: {offline}</span>}
            </span>
          </label>
        );
      })}
    </div>
  );
}
