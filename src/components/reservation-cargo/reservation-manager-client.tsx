import { fetchAuthSession } from "aws-amplify/auth";
import { ReservationDomain } from "./reservation-domain";
import { ReservationEventDomain } from "./reservation-event-domain";
import { ReservationMoveDomain } from "./reservation-move-domain";

export const listReservations = async (): Promise<ReservationDomain[]> => {
    const session = await fetchAuthSession();
    let url = 'https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev/listReservations'
    
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            "Authorization": `Bearer ${session.tokens?.accessToken?.toString()}`,
            "Content-Type": "application/json",
            "Accept": "*/*"
        }
    });
    const result = (await response.json()).items as ReservationDomain[];
    return result;
}

export const listReservationMoves = async (): Promise<ReservationMoveDomain[]> => {
    const session = await fetchAuthSession();
    let url = 'https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev/listReservationMoves'
    
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            "Authorization": `Bearer ${session.tokens?.accessToken?.toString()}`,
            "Content-Type": "application/json",
            "Accept": "*/*"
        }
    });
    const result = (await response.json()).items as ReservationMoveDomain[];
    return result;
}

export const listReservationEvents = async (): Promise<ReservationEventDomain[]> => {
    const session = await fetchAuthSession();
    let url = 'https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev/listReservationEvents'
    
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            "Authorization": `Bearer ${session.tokens?.accessToken?.toString()}`,
            "Content-Type": "application/json",
            "Accept": "*/*"
        }
    });
    const result = (await response.json()).items as ReservationEventDomain[];
    return result;
}

export const getReservation = async (reservationId:string): Promise<ReservationDomain> => {
    const session = await fetchAuthSession();
    let url = 'https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev/listReservations'
    
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            "Authorization": `Bearer ${session.tokens?.accessToken?.toString()}`,
            "Content-Type": "application/json",
            "Accept": "*/*"
        },
        body:JSON.stringify({
            "reservationId":reservationId
        })
    });
    const result = (await response.json()).items[0] as ReservationDomain;
    return result;
}

export const updateReservation = async (reservation:ReservationDomain): Promise<any> => {
    const session = await fetchAuthSession();
    let url = 'https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev/saveReservation'
    
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            "Authorization": `Bearer ${session.tokens?.accessToken?.toString()}`,
            "Content-Type": "application/json",
            "Accept": "*/*"
        },
        body:JSON.stringify(reservation)
    });
    const result = (await response.json())
    return result;
}

export const deleteReservation = async (reservationId:string): Promise<any> => {
    const session = await fetchAuthSession();
    let url = `https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev/deleteReservation?reservationId=${reservationId}`
    
    const response = await fetch(url, {
        method: 'DELETE',
        headers: {
            "Authorization": `Bearer ${session.tokens?.accessToken?.toString()}`,
            "Content-Type": "application/json",
            "Accept": "*/*"
        }
    });
    const result = (await response.json())
    return result;
}

export const createReservation = async (reservation:ReservationDomain): Promise<any> => {
    const session = await fetchAuthSession();
    let url = 'https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev/createReservation'
    
    const response = await fetch(url, {
        method: 'PUT',
        headers: {
            "Authorization": `Bearer ${session.tokens?.accessToken?.toString()}`,
            "Content-Type": "application/json",
            "Accept": "*/*"
        },
        body:JSON.stringify(reservation)
    });
    const result = (await response.json())
    return result;
}


export const getReservationMove = async (moveId:string): Promise<ReservationMoveDomain> => {
    const session = await fetchAuthSession();
    let url = 'https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev/listReservationMoves'
    
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            "Authorization": `Bearer ${session.tokens?.accessToken?.toString()}`,
            "Content-Type": "application/json",
            "Accept": "*/*"
        },
        body:JSON.stringify({
            "moveId":moveId
        })
    });
    const result = (await response.json()).items[0] as ReservationMoveDomain;
    return result;
}
export const updateReservationMove = async (reservationMove:ReservationMoveDomain): Promise<any> => {
    const session = await fetchAuthSession();
    let url = 'https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev/saveReservationMove'
    
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            "Authorization": `Bearer ${session.tokens?.accessToken?.toString()}`,
            "Content-Type": "application/json",
            "Accept": "*/*"
        },
        body:JSON.stringify(reservationMove)
    });
    const result = (await response.json())
    return result;
}

export const deleteReservationMove = async (moveId:string): Promise<any> => {
    const session = await fetchAuthSession();
    let url = `https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev/deleteReservationMove?moveId=${moveId}`
    
    const response = await fetch(url, {
        method: 'DELETE',
        headers: {
            "Authorization": `Bearer ${session.tokens?.accessToken?.toString()}`,
            "Content-Type": "application/json",
            "Accept": "*/*"
        }
    });
    const result = (await response.json())
    return result;
}

export const createReservationMove = async (reservationMove:ReservationMoveDomain): Promise<any> => {
    const session = await fetchAuthSession();
    let url = 'https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev/createReservationMove'
    
    const response = await fetch(url, {
        method: 'PUT',
        headers: {
            "Authorization": `Bearer ${session.tokens?.accessToken?.toString()}`,
            "Content-Type": "application/json",
            "Accept": "*/*"
        },
        body:JSON.stringify(reservationMove)
    });
    const result = (await response.json())
    return result;
}

export const getReservationEvent = async (eventId:string): Promise<ReservationEventDomain> => {
    const session = await fetchAuthSession();
    let url = 'https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev/listReservationEvents'
    
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            "Authorization": `Bearer ${session.tokens?.accessToken?.toString()}`,
            "Content-Type": "application/json",
            "Accept": "*/*"
        },
        body:JSON.stringify({
            "eventId":eventId
        })
    });
    const result = (await response.json()).items[0] as ReservationEventDomain;
    return result;
}

export const deleteReservationEvent = async (eventId:string): Promise<any> => {
    const session = await fetchAuthSession();
    let url = `https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev/deleteReservationEvent?eventId=${eventId}`
    
    const response = await fetch(url, {
        method: 'DELETE',
        headers: {
            "Authorization": `Bearer ${session.tokens?.accessToken?.toString()}`,
            "Content-Type": "application/json",
            "Accept": "*/*"
        }
    });
    const result = (await response.json())
    return result;
}

export const createReservationEvent = async (reservationEvent:ReservationEventDomain): Promise<any> => {
    const session = await fetchAuthSession();
    let url = 'https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev/createReservationEvent'
    
    const response = await fetch(url, {
        method: 'PUT',
        headers: {
            "Authorization": `Bearer ${session.tokens?.accessToken?.toString()}`,
            "Content-Type": "application/json",
            "Accept": "*/*"
        },
        body:JSON.stringify(reservationEvent)
    });
    const result = (await response.json())
    return result;
}



// I-3: equipment types and reservation requests.
// These routes verify the caller's ID token, so they send it instead of the access token.
const RESERVATIONS_API = 'https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev'

export type EquipmentTypeOption = {
    equipmentType: string,
    label: string,
    defaultDurationMins: number,
}

// The two tabs of the Reserve dialog: pick known cargo units on one Bill of Lading, or describe how many to pick up.
// A visit uses one equipment type and one duration, however many units it covers.
export type ReservationRequestInput =
    | { preferredStartAt: string, equipmentType: string, cargoUnitIDs: string[] }
    | {
        preferredStartAt: string,
        equipmentType: string,
        describedUnits: { cargoUnitID: string, quantity: number, description?: string }
    }

export type UnitSelection = "SELECTED" | "DESCRIBED"

// One of the TC's units on the Bill of Lading, as the Reserve dialog lists it.
export type ReservableCargoUnit = {
    cargoUnitID: string,
    billOfLading: string | null,
    vesselID: string | null,
    weight: string | number | null,
    weightUnit: string | null,
    yardBlock: string | null,
    hazmatClass: string | null,
    containerStatus: string | null,
    available: boolean,
    reason: string | null
}

export type ReservableCargoUnits = {
    cargoUnitID: string,
    billOfLading: string | null,
    terminalId: string | null,
    // Units this TC already asked for on this BL with "Describe units" requests the terminal hasn't resolved.
    describedHeld: number,
    // How many units can go on a new visit: the available ones minus describedHeld.
    availableCount: number,
    units: ReservableCargoUnit[]
}

export type ReservationRequestResult = {
    reservationId: string,
    confirmationCode: string,
    status: string,
    terminalId: string,
    startAt: string,
    endAt: string,
    durationMins: number,
    equipmentType: string,
    unitSelection: UnitSelection,
    unitCount: number,
    billOfLading: string | null,
    cargoUnitIDs: string[]
}

const idTokenHeaders = async () => {
    const session = await fetchAuthSession();
    return {
        "Authorization": `Bearer ${session.tokens?.idToken?.toString()}`,
        "Content-Type": "application/json",
        "Accept": "*/*"
    };
}

const readJsonOrThrow = async (response: Response) => {
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(body?.message || `Request failed (${response.status})`);
    }
    return body;
}

// The days a Transportation Coordinator can book: today through two weeks ahead, each with its open intervals in
// the terminal's local time ("07:00"-"17:00"); a closure replaces the day's hours (none = closed all day).
export type BookingDay = { date: string, day: string, open: { open: string, close: string }[], closure?: string }
export type BookingSchedule = { timeZone: string, horizonDays: number, lastDate: string, hoursSet: boolean, days: BookingDay[] }
export type BookingOptions = { terminalId: string, items: EquipmentTypeOption[], schedule?: BookingSchedule }

// Equipment and bookable days for a cargo unit's terminal (Reserve dialog) or a terminal (TO and TC changes).
export const listBookingOptions = async (target: { cargoUnitID: string } | { terminalId: string }): Promise<BookingOptions> => {
    const query = new URLSearchParams(target as Record<string, string>);
    const response = await fetch(`${RESERVATIONS_API}/listEquipmentTypes?${query}`, {
        method: 'GET',
        headers: await idTokenHeaders()
    });
    return (await readJsonOrThrow(response)) as BookingOptions;
}

// The TC's units on a Bill of Lading: from one of its cargo units, or (for a BL assigned to them) the BL itself.
export const listReservableCargoUnits = async (target: string | { billOfLading: string }): Promise<ReservableCargoUnits> => {
    const query = typeof target === "string" ? `cargoUnitID=${encodeURIComponent(target)}` : `billOfLading=${encodeURIComponent(target.billOfLading)}`;
    const response = await fetch(`${RESERVATIONS_API}/listReservableCargoUnits?${query}`, {
        method: 'GET',
        headers: await idTokenHeaders()
    });
    return (await readJsonOrThrow(response)) as ReservableCargoUnits;
}

export const createReservationRequest = async (request: ReservationRequestInput): Promise<ReservationRequestResult> => {
    const response = await fetch(`${RESERVATIONS_API}/createReservationRequest`, {
        method: 'PUT',
        headers: await idTokenHeaders(),
        body: JSON.stringify(request)
    });
    return (await readJsonOrThrow(response)) as ReservationRequestResult;
}

// I-4: terminal review. These routes are for Terminal Operators of the reservation's terminal.
// One cargo unit on a requested visit (I-4 review).
export type ReviewMove = {
    moveId: string,
    sequence: number,
    cargoUnitID: string,
    moveType: string,
    billOfLading?: string | null,
    vesselID?: string,
    origin?: string,
    weight?: string | number | null,
    weightUnit?: string | null,
    yardBlock?: string | null,
    hazmatClass?: string | null,
    containerStatus?: string | null,
    // Names of the active holds, e.g. ["customs"].
    holds?: string[],
    bcoName?: string,
    bcoEmail?: string,
    transopName?: string,
    transopEmail?: string
}

export type VisitEquipment = { equipmentType: string, label: string }

// A "Describe units" request: the TO picks `quantity` of the available candidates when accepting.
export type DescribedUnitsForReview = {
    moveId: string,
    quantity: number,
    description: string | null,
    billOfLading: string,
    candidates: (ReservableCargoUnit & { bcoName: string | null, origin: string | null })[]
}

export type ReservationForReview = {
    reservationId: string,
    confirmationCode: string,
    status: string,
    terminalId: string,
    preferredStartAt: string,
    startAt: string,
    endAt: string,
    // One duration and one or more equipment types for the whole visit.
    durationMins: number,
    equipment: VisitEquipment[],
    unitSelection: UnitSelection,
    unitCount: number,
    billOfLading: string | null,
    cargoOwnerEmails: string[],
    requestingUserEmail: string,
    requestingUserName?: string,
    createdAt: string,
    // Empty for a "Describe units" request until the TO picks the units.
    moves: ReviewMove[],
    describedUnits: DescribedUnitsForReview | null,
    // Gangs with an outage during the requested window: gangId -> "Maintenance, 2026-12-02 08:00 to 12:00".
    offlineGangs: Record<string, string>,
    // Equipment units with an outage during the requested window: unitId -> reason and time.
    offlineEquipmentUnits?: Record<string, string>,
    // Requested units that can no longer go on this visit (the BCO unassigned one, say). Any: the TO can only deny.
    unitProblems?: string[]
}

export type GangOption = {
    gangId: string,
    name: string,
    equipmentTypes: string[]
}

// A named machine at the terminal (Capacity > Equipment), e.g. "Forklift 2". The TO assigns these to a visit.
export type EquipmentUnitOption = {
    unitId: string,
    name: string,
    equipmentType: string,
    inService: boolean
}

export type ReservationRequestsResult = {
    items: ReservationForReview[],
    // Active gangs per terminal the TO belongs to.
    gangs: Record<string, GangOption[]>,
    // Active equipment units per terminal the TO belongs to.
    equipmentUnits: Record<string, EquipmentUnitOption[]>
}

export const listReservationRequests = async (): Promise<ReservationRequestsResult> => {
    const response = await fetch(`${RESERVATIONS_API}/listReservationRequests`, {
        method: 'GET',
        headers: await idTokenHeaders()
    });
    const body = await readJsonOrThrow(response);
    return {
        items: body.items as ReservationForReview[],
        gangs: (body.gangs || {}) as Record<string, GangOption[]>,
        equipmentUnits: (body.equipmentUnits || {}) as Record<string, EquipmentUnitOption[]>
    };
}

export type ResourceAvailability = {
    offlineGangs: Record<string, string>,
    offlineEquipmentUnits: Record<string, string>
}

// Which gangs and equipment units are offline (outages) at any point in [startAt, endAt). Used when Modify changes the time.
export const listGangAvailability = async (terminalId: string, startAt: string, endAt: string): Promise<ResourceAvailability> => {
    const query = new URLSearchParams({ terminalId, startAt, endAt });
    const response = await fetch(`${RESERVATIONS_API}/listGangAvailability?${query}`, {
        method: 'GET',
        headers: await idTokenHeaders()
    });
    const body = await readJsonOrThrow(response);
    return {
        offlineGangs: (body.offlineGangs || {}) as Record<string, string>,
        offlineEquipmentUnits: (body.offlineEquipmentUnits || {}) as Record<string, string>
    };
}

// Approve as requested. Gangs and equipment units are for the whole visit (one or more of each). cargoUnitIDs: the
// cargo units picked for a "Describe units" request (exactly the number asked).
export const acceptReservation = async (request: {
    reservationId: string,
    gangIds: string[],
    equipmentUnitIds: string[],
    cargoUnitIDs?: string[]
}) => {
    const response = await fetch(`${RESERVATIONS_API}/acceptReservation`, {
        method: 'POST',
        headers: await idTokenHeaders(),
        body: JSON.stringify(request)
    });
    return readJsonOrThrow(response);
}

// Approve with changes. The dialog sends one equipment type; durationMins defaults to that type's duration.
export const modifyReservation = async (request: {
    reservationId: string,
    startAt: string,
    equipmentTypes: string[],
    durationMins?: number,
    gangIds: string[],
    equipmentUnitIds: string[],
    cargoUnitIDs?: string[]
}) => {
    const response = await fetch(`${RESERVATIONS_API}/modifyReservation`, {
        method: 'POST',
        headers: await idTokenHeaders(),
        body: JSON.stringify(request)
    });
    return readJsonOrThrow(response);
}

// Marks the request DENIED with a reason and keeps its history (the old version deleted moves and events).
// reasonCode is the dialog's choice (OTHER for free text), kept for KPIs; reason is the text the TC sees.
export const denyReservation = async (reservationId: string, reason: string, reasonCode = "OTHER") => {
    const response = await fetch(`${RESERVATIONS_API}/denyReservation`, {
        method: 'POST',
        headers: await idTokenHeaders(),
        body: JSON.stringify({ reservationId, reason, reasonCode })
    });
    return readJsonOrThrow(response);
}

export const listEquipmentTypesForTerminal = async (terminalId: string): Promise<EquipmentTypeOption[]> => {
    const response = await fetch(`${RESERVATIONS_API}/listEquipmentTypes?terminalId=${encodeURIComponent(terminalId)}`, {
        method: 'GET',
        headers: await idTokenHeaders()
    });
    return (await readJsonOrThrow(response)).items as EquipmentTypeOption[];
}

// ---- I-6, I-7, I-8: a confirmed visit's life ----------------------------------------------------------------

export type ActiveReservationStatus = "CONFIRMED" | "IN_PROGRESS" | "DENIED" | "CANCELLED" | "NO_SHOW" | "COMPLETED"

export type ReservationChangeRequest = {
    changeRequestId: string,
    startAt: string,
    endAt: string,
    durationMins: number,
    overtimeAccepted: boolean,
    note?: string,
    requestedAt: string,
    requestedBy: string,
    requestedByName?: string,
    // For the TO: gangs and equipment units with an outage during the new time (gangId/unitId -> reason and time).
    offlineGangs?: Record<string, string>,
    offlineEquipmentUnits?: Record<string, string>
}

export type AssignedGang = { gangId: string, name: string }
export type VisitUnit = {
    cargoUnitID: string,
    weight: string | number | null,
    weightUnit: string | null,
    yardBlock: string | null,
    hazmatClass: string | null,
    containerStatus?: string | null,
    holds?: string[],
    bcoName: string | null,
    bcoEmail: string | null
}
export type AssignedEquipmentUnit = { unitId: string, name: string, equipmentType: string }

export type ActiveReservation = {
    reservationId: string,
    confirmationCode: string,
    status: ActiveReservationStatus,
    terminalId: string,
    startAt: string,
    endAt: string,
    durationMins: number,
    overtimeAccepted: boolean,
    modifiedByTerminal: boolean,
    requestingUserEmail: string,
    requestingUserName: string | null,
    billOfLading: string | null,
    cargoUnitIDs: string[],
    // Each unit's details and the BCOs' emails, for the dialogs' reservation box.
    units?: VisitUnit[],
    cargoOwnerEmails?: string[],
    equipment: VisitEquipment[],
    // What the TO assigned when confirming (or when accepting a change).
    gangs: AssignedGang[],
    equipmentUnits: AssignedEquipmentUnit[],
    // The slot is over and nothing has been recorded: the TO marks what happened.
    requiresOutcome: boolean,
    // A TC's reschedule or overtime waiting for the TO. The original booking stands meanwhile.
    changeRequest: ReservationChangeRequest | null,
    // The last change the TC asked for and the TO's answer. previousStartAt: the time before it (newer records only).
    lastChangeDecision: {
        decision: "ACCEPT" | "DECLINE",
        note?: string,
        at: string,
        previousStartAt?: string,
        requested?: { startAt: string, overtimeAccepted?: boolean }
    } | null,
    // For DENIED, CANCELLED and NO_SHOW: the reason or note left with it.
    closedNote: { status: string, note: string | null, at: string, byRole: string | null } | null,
    // For COMPLETED: when the TO marked it picked up.
    completedAt?: string | null,
    updatedAt: string
}

export type ActiveReservationsResult = {
    items: ActiveReservation[],
    // TO only: active gangs and equipment units per terminal, to assign when accepting a change. Empty for others.
    gangs: Record<string, GangOption[]>,
    equipmentUnits: Record<string, EquipmentUnitOption[]>
}

// The caller's visits: a TO's terminals, a TC's own, a BCO's cargo. Active ones plus those closed in the last 30 days.
export const listActiveReservations = async (): Promise<ActiveReservationsResult> => {
    const response = await fetch(`${RESERVATIONS_API}/listActiveReservations`, { method: 'GET', headers: await idTokenHeaders() });
    const body = await readJsonOrThrow(response);
    return {
        items: body.items as ActiveReservation[],
        gangs: (body.gangs || {}) as Record<string, GangOption[]>,
        equipmentUnits: (body.equipmentUnits || {}) as Record<string, EquipmentUnitOption[]>
    };
}

export type ReservationOutcome = "COMPLETED" | "NO_SHOW" | "CANCELLED" | "CHANGE_REQUESTED"

// TO: what happened, or a reschedule (CHANGE_REQUESTED with startAt; overtimeAccepted when outside opening hours).
export const recordReservationOutcome = async (request: {
    reservationId: string,
    outcome: ReservationOutcome,
    note?: string,
    startAt?: string,
    durationMins?: number,
    overtimeAccepted?: boolean
}) => {
    const response = await fetch(`${RESERVATIONS_API}/recordReservationOutcome`, {
        method: 'POST', headers: await idTokenHeaders(), body: JSON.stringify(request)
    });
    return readJsonOrThrow(response);
}

// TC: ask to move the visit (later, or after hours with overtime). The terminal accepts or declines.
export const requestReservationChange = async (request: { reservationId: string, startAt: string, overtimeAccepted?: boolean, note?: string }) => {
    const response = await fetch(`${RESERVATIONS_API}/requestReservationChange`, {
        method: 'POST', headers: await idTokenHeaders(), body: JSON.stringify(request)
    });
    return readJsonOrThrow(response);
}

// TO: answer a TC's change. Accept assigns the gangs and equipment units for the new time; Decline gives a reason
// (reasonCode from the list, OTHER for free text; note is the text the TC sees).
export const reviewReservationChange = async (request: {
    reservationId: string,
    decision: "ACCEPT" | "DECLINE",
    note?: string,
    reasonCode?: string,
    gangIds?: string[],
    equipmentUnitIds?: string[]
}) => {
    const response = await fetch(`${RESERVATIONS_API}/reviewReservationChange`, {
        method: 'POST', headers: await idTokenHeaders(), body: JSON.stringify(request)
    });
    return readJsonOrThrow(response);
}

// TC: cancel straight away.
export const cancelReservation = async (request: { reservationId: string, note?: string }) => {
    const response = await fetch(`${RESERVATIONS_API}/cancelReservation`, {
        method: 'POST', headers: await idTokenHeaders(), body: JSON.stringify(request)
    });
    return readJsonOrThrow(response);
}
