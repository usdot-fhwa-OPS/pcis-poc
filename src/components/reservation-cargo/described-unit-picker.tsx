import { Info } from "lucide-react";
import { Checkbox } from "../ui/checkbox";
import { DescribedUnitsForReview } from "./reservation-manager-client";

type DescribedUnitPickerProps = {
  described: DescribedUnitsForReview;
  value: string[];
  onChange: (cargoUnitIDs: string[]) => void;
};

// For a "Describe units" request the TO picks exactly the number of units asked, from the TC's free units on the BL.
export function DescribedUnitPicker({ described, value, onChange }: DescribedUnitPickerProps) {
  const { quantity, candidates } = described;
  const available = candidates.filter((c) => c.available);

  function toggle(cargoUnitID: string, checked: boolean) {
    onChange(checked ? [...value.filter((id) => id !== cargoUnitID), cargoUnitID] : value.filter((id) => id !== cargoUnitID));
  }

  return (
    <div className="grid gap-2">
      {described.description && (
        <div className="flex gap-2 rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs leading-5 text-blue-900">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            <span className="font-semibold">Note from the Transportation Coordinator: </span>
            <span className="whitespace-pre-wrap">{described.description}</span>
          </p>
        </div>
      )}
      <p className="text-sm font-semibold">
        Pick {quantity} cargo unit{quantity === 1 ? "" : "s"} <span className="text-red-600">*</span>
      </p>
      {available.length < quantity && (
        <p className="text-xs text-red-600">
          Only {available.length} unit{available.length === 1 ? " is" : "s are"} free on this Bill of Lading. Deny the request or ask the
          Transportation Coordinator to change it.
        </p>
      )}
      <div className="max-h-48 overflow-y-auto rounded-md border divide-y">
        {candidates.map((c) => {
          const checked = value.includes(c.cargoUnitID);
          const disabled = !c.available || (!checked && value.length >= quantity);
          const details = [
            c.weight !== null && c.weight !== "" ? `${c.weight}${c.weightUnit ? ` ${c.weightUnit}` : ""}` : null,
            c.yardBlock ? `Yard ${c.yardBlock}` : null,
            c.hazmatClass ? `Hazmat class ${c.hazmatClass}` : null,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <label key={c.cargoUnitID} className={`flex items-start gap-3 px-3 py-2 text-sm ${disabled ? "opacity-60" : "cursor-pointer"}`}>
              <Checkbox className="mt-0.5" checked={checked} disabled={disabled} onCheckedChange={(v) => toggle(c.cargoUnitID, v === true)} />
              <span className="grid gap-0.5">
                <span className="font-medium">{c.cargoUnitID}</span>
                {details && <span className="text-xs text-muted-foreground">{details}</span>}
                {!c.available && c.reason && <span className="text-xs text-amber-700">{c.reason}</span>}
              </span>
            </label>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        {value.length} of {quantity} picked
      </p>
    </div>
  );
}
