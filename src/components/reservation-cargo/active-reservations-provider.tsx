import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { listActiveReservations, ActiveReservation, EquipmentUnitOption, GangOption } from "./reservation-manager-client";
import { ActiveReservationsContext, indexByUnit, Viewer } from "./active-reservations-context";

type ActiveReservationsProviderProps = {
  viewer: Viewer;
  children: ReactNode;
  // The page's own reload for its old CargoUnits lists, run after any visit changes.
  onChanged?: () => void | Promise<void>;
  // Bump to reload, e.g. from the live cargo-update channel.
  refreshKey?: number;
};

const POLL_MS = 60_000;

// Loads the caller's visits from the Reservations tables (I-6 to I-8) for the Ongoing tables, which still list
// cargo units from the old CargoUnits fields: each row looks up its unit's visit here. Reloads every minute so
// "In Progress" and "Requires Outcome" appear without a page refresh. If the call fails the rows act as before.
export function ActiveReservationsProvider({ viewer, children, onChanged, refreshKey }: ActiveReservationsProviderProps) {
  const [items, setItems] = useState<ActiveReservation[]>([]);
  const [gangs, setGangs] = useState<Record<string, GangOption[]>>({});
  const [equipmentUnits, setEquipmentUnits] = useState<Record<string, EquipmentUnitOption[]>>({});
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await listActiveReservations();
      setItems(result.items);
      setGangs(result.gangs);
      setEquipmentUnits(result.equipmentUnits);
      setLoaded(true);
    } catch (error) {
      console.error("Couldn't load reservations", error);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load, refreshKey]);

  const refresh = useCallback(async () => {
    await Promise.all([load(), onChanged?.()]);
  }, [load, onChanged]);

  const value = useMemo(
    () => ({ viewer, items, byUnit: indexByUnit(items), gangs, equipmentUnits, loaded, refresh }),
    [viewer, items, gangs, equipmentUnits, loaded, refresh]
  );
  return <ActiveReservationsContext.Provider value={value}>{children}</ActiveReservationsContext.Provider>;
}
