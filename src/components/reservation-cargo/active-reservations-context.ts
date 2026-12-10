import { createContext, useContext } from "react";
import type { ActiveReservation, EquipmentUnitOption, GangOption } from "./reservation-manager-client";

// Who is looking at the Ongoing tables: it decides wording ("Requires Outcome" for the TO) and which actions show.
export type Viewer = "TERMINAL_OPERATOR" | "TRANSPORTATION_COORDINATOR" | "CARGO_OWNER";

// For one cargo unit: the visit it's on now (CONFIRMED or IN_PROGRESS), the latest visit that ended without a
// pickup (DENIED, CANCELLED, NO_SHOW) so its reason or note can be shown next to the unit, and the visit it was
// picked up on (COMPLETED, last 30 days) for the Completed tables.
export type UnitVisits = { active?: ActiveReservation; closed?: ActiveReservation; completed?: ActiveReservation };

export type ActiveReservationsValue = {
  viewer: Viewer;
  items: ActiveReservation[];
  byUnit: Map<string, UnitVisits>;
  // TO only: each terminal's active gangs and equipment units, for accepting a change. Empty for others.
  gangs: Record<string, GangOption[]>;
  equipmentUnits: Record<string, EquipmentUnitOption[]>;
  loaded: boolean;
  // Reloads the visits and the page's own (old CargoUnits) lists.
  refresh: () => Promise<void>;
};

export const ActiveReservationsContext = createContext<ActiveReservationsValue | null>(null);

const ACTIVE = new Set(["CONFIRMED", "IN_PROGRESS"]);

export function indexByUnit(items: ActiveReservation[]) {
  const byUnit = new Map<string, UnitVisits>();
  for (const item of items) {
    for (const id of item.cargoUnitIDs) {
      const entry = byUnit.get(id) ?? {};
      if (ACTIVE.has(item.status)) {
        if (!entry.active || item.startAt < entry.active.startAt) entry.active = item;
      } else if (item.status === "COMPLETED") {
        if (!entry.completed || item.updatedAt > entry.completed.updatedAt) entry.completed = item;
      } else if (!entry.closed || item.updatedAt > entry.closed.updatedAt) {
        entry.closed = item;
      }
      byUnit.set(id, entry);
    }
  }
  return byUnit;
}

// The visits for a cargo unit row, or {} outside a provider or before they load (rows then behave as before).
export function useUnitVisits(cargoUnitID: string | undefined): UnitVisits {
  const ctx = useContext(ActiveReservationsContext);
  return (cargoUnitID && ctx?.byUnit.get(cargoUnitID)) || {};
}

export function useActiveReservations() {
  return useContext(ActiveReservationsContext);
}
