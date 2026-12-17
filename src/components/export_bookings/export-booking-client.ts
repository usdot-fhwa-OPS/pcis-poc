import { useCallback, useEffect, useState } from "react";
import { fetchAuthSession } from "aws-amplify/auth";
import type { BlAssignment } from "../bco_bookings/bill-of-lading-client";

// Export booking assignment (reservations-manager, export-booking.mjs): the BCO assigns an export booking to one or
// more Transportation Coordinators; each accepts or declines once, then requests drop-offs for its units (X-3). The
// fields follow the Port of Virginia export booking API, with cargoUnits in place of its containers.
const RESERVATIONS_API = "https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev";

export type ExportCargoUnit = {
  cargoUnitID: string;
  // Ro-Ro, Breakbulk, Project.
  cargoType: string | null;
  description: string | null;
  weight: string | number | null;
  weightUnit: string | null;
  hazmatClass: string | null;
  // When it came through the gate and when it was loaded (from the port; null until then).
  inTime: string | null;
  vesselLoadTime: string | null;
  // TC only: another TC has this unit on a drop-off.
  reservedByOther?: boolean;
};

// A drop-off reservation for some of a booking's units (example data until X-3 builds the requests).
export type ExportDropOff = {
  reservationId: string;
  confirmationCode: string;
  status: "REQUESTED" | "CONFIRMED" | "IN_PROGRESS" | "COMPLETED" | "DENIED" | "CANCELLED" | "NO_SHOW";
  transopEmail: string | null;
  transopName: string | null;
  startAt: string | null;
  durationMins: number | null;
  cargoUnitIDs: string[];
  requestedAt: string | null;
  completedAt: string | null;
  // A TC's reschedule waiting for the Terminal Operator; the original time stands meanwhile.
  changeRequest: { startAt: string; note: string | null; requestedAt: string | null } | null;
};

export type ExportBooking = {
  terminalId: string;
  terminalName: string;
  bookingNumber: string;
  shippingLine: string | null;
  shippingLineScac: string | null;
  vesselName: string | null;
  outboundVoyageNumber: string | null;
  // Terminal local time, no zone (e.g. "2026-12-20T07:00:00").
  beginReceiveDate: string | null;
  vesselEtaDate: string | null;
  vesselEtdDate: string | null;
  // Set when the shipping line cancelled the booking.
  canceledDate: string | null;
  lineItems: { type: string; quantity: number }[];
  cargoUnits: ExportCargoUnit[];
  bcoName: string | null;
  bcoEmail: string | null;
  // The BCO and the TO see every TC; a TC sees only their own.
  assignments: BlAssignment[];
  // The BCO and the TO see every drop-off; a TC sees only their own.
  dropOffs: ExportDropOff[];
};

export type ExportBookingKey = { terminalId: string; bookingNumber: string };

export const exportBookingKey = (b: ExportBookingKey) => `${b.terminalId}|${b.bookingNumber}`;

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

const post = async (path: string, body: unknown) =>
  readJsonOrThrow(await fetch(`${RESERVATIONS_API}/${path}`, { method: "POST", headers: await headers(), body: JSON.stringify(body) }));

export const listExportBookings = async (): Promise<ExportBooking[]> => {
  const response = await fetch(`${RESERVATIONS_API}/listExportBookings`, { method: "GET", headers: await headers() });
  return (await readJsonOrThrow(response)).items as ExportBooking[];
};

export const assignExportBooking = async (key: ExportBookingKey, transopEmails: string[]) =>
  post("assignExportBooking", { ...key, transopEmails }) as Promise<ExportBookingKey & { added: string[]; assignments: BlAssignment[] }>;

export const removeExportBookingAssignment = async (key: ExportBookingKey, transopEmail: string) =>
  post("removeExportBookingAssignment", { ...key, transopEmail }) as Promise<ExportBookingKey & { assignments: BlAssignment[] }>;

export const respondExportBookingAssignment = async (key: ExportBookingKey, decision: "ACCEPT" | "DECLINE") =>
  post("respondExportBookingAssignment", { ...key, decision });

const POLL_MS = 60_000;

// The caller's export bookings, reloaded every minute and when refreshKey changes. `enabled: false` loads nothing.
export function useExportBookings(refreshKey?: number, enabled = true) {
  const [bookings, setBookings] = useState<ExportBooking[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    try {
      setBookings(await listExportBookings());
      setError(undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    load();
    const timer = window.setInterval(load, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load, refreshKey, enabled]);

  return { bookings, loaded, error, reload: load };
}
