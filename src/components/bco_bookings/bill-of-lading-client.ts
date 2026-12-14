import { fetchAuthSession } from "aws-amplify/auth";

// Bill of Lading assignment (reservations-manager, bill-of-lading.mjs): the BCO assigns a whole BL to one or more
// Transportation Coordinators; each accepts or declines once, then reserves the units that are ready.
const RESERVATIONS_API = "https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev";

export type BlAssignmentStatus = "PENDING" | "ACCEPTED" | "DECLINED";

export type BlAssignment = {
  email: string;
  name: string | null;
  status: BlAssignmentStatus;
  assignedAt: string | null;
  respondedAt: string | null;
};

export type BlUnitReservation = {
  reservationId: string;
  confirmationCode: string;
  status: string;
  startAt: string | null;
  requestingUserName: string | null;
  requestingUserEmail: string | null;
};

export type BlUnit = {
  cargoUnitID: string;
  containerStatus: string;
  // Names of the active holds, e.g. ["customs"].
  holds: string[];
  onHold: boolean;
  weight: string | number | null;
  weightUnit: string | null;
  yardBlock: string | null;
  hazmatClass: string | null;
  origin: string | null;
  destination: string | null;
  arrivalDate: string | null;
  terminalId: string | null;
  // Who reserved it, and the unit's old status fields.
  transopName: string | null;
  transopEmail: string | null;
  reservationId: string | null;
  reservation: BlUnitReservation | null;
  reservationStatus: string | null;
  reservationDate: string | null;
  reservationTime: string | null;
  resPickupDate: string | null;
  // TC view only: another Transportation Coordinator on this BL reserved it (who, and the reservation, are hidden).
  reservedByOther?: boolean;
};

export type BillOfLading = {
  // null for a unit with no BL (listed on its own; it can't be assigned this way).
  billOfLading: string | null;
  terminals: { terminalId: string; name: string }[];
  vesselID: string | null;
  arrivalDate: string | null;
  bcoName: string | null;
  bcoEmail: string | null;
  // The BCO sees every TC; a TC sees only their own.
  assignments: BlAssignment[];
  units: BlUnit[];
};

const headers = async () => {
  const session = await fetchAuthSession();
  return {
    Authorization: `Bearer ${session.tokens?.idToken?.toString()}`,
    "Content-Type": "application/json",
    Accept: "*/*",
  };
};

const readJsonOrThrow = async (response: Response) => {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.message || `Request failed (${response.status})`);
  return body;
};

export const listBillsOfLading = async (): Promise<BillOfLading[]> => {
  const response = await fetch(`${RESERVATIONS_API}/listBillsOfLading`, { method: "GET", headers: await headers() });
  return (await readJsonOrThrow(response)).items as BillOfLading[];
};

export const assignBillOfLading = async (billOfLading: string, transopEmails: string[]) => {
  const response = await fetch(`${RESERVATIONS_API}/assignBillOfLading`, {
    method: "POST",
    headers: await headers(),
    body: JSON.stringify({ billOfLading, transopEmails }),
  });
  return readJsonOrThrow(response) as Promise<{ billOfLading: string; added: string[]; assignments: BlAssignment[] }>;
};

export const removeBillOfLadingAssignment = async (billOfLading: string, transopEmail: string) => {
  const response = await fetch(`${RESERVATIONS_API}/removeBillOfLadingAssignment`, {
    method: "POST",
    headers: await headers(),
    body: JSON.stringify({ billOfLading, transopEmail }),
  });
  return readJsonOrThrow(response) as Promise<{ billOfLading: string; assignments: BlAssignment[] }>;
};

export const respondBillOfLadingAssignment = async (billOfLading: string, decision: "ACCEPT" | "DECLINE") => {
  const response = await fetch(`${RESERVATIONS_API}/respondBillOfLadingAssignment`, {
    method: "POST",
    headers: await headers(),
    body: JSON.stringify({ billOfLading, decision }),
  });
  return readJsonOrThrow(response);
};

// Old CargoUnits statuses a unit has while it's on a visit, and once it's picked up.
export const ON_VISIT_STATUSES = ["Pending Reservation Approval", "Pending Pick Up", "Late for Pick Up"];
export const PICKED_UP_STATUS = "Picked Up";
// Reservation statuses that keep a unit on a visit.
const HOLDING_STATUSES = ["REQUESTED", "CONFIRMED", "IN_PROGRESS", "LATE", "CHANGE_REQUESTED"];

// Where a unit is in the BCO's lists: still to be reserved (Upcoming), on a visit (Ongoing), or picked up (Completed).
// For a Transportation Coordinator, a unit another TC reserved is "other": in none of their lists, only counted.
export function unitStage(unit: BlUnit): "upcoming" | "ongoing" | "completed" | "other" {
  if (unit.reservedByOther) return "other";
  if (unit.reservation?.status === "COMPLETED" || unit.reservationStatus === PICKED_UP_STATUS) return "completed";
  if (unit.reservation && HOLDING_STATUSES.includes(unit.reservation.status)) return "ongoing";
  if (unit.reservationStatus && ON_VISIT_STATUSES.includes(unit.reservationStatus)) return "ongoing";
  return "upcoming";
}
