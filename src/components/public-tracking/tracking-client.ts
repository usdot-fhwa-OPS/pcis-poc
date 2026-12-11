const TRACK_URL = 'https://ubw4jy0m7j.execute-api.us-east-1.amazonaws.com/dev/public/track'

export type TrackingCargoUnit = {
  // null for a "Describe units" request until the terminal picks the units; quantity and description say what was asked.
  cargoUnitID: string | null
  quantity?: number | null
  description?: string | null
  equipmentType: string | null
  vessel: string | null
  origin: string | null
  destination: string | null
  weight: string | null
  weightUnit: string | null
  hazmatClass: string | null
  unNumber: string | null
  containerStatus: string | null
  location: string | null
  arrivalDate: string | null
  pickupStatus: string | null
  bcoName: string | null
  transportationCoordinatorName: string | null
}

export type TrackingHistoryEntry = {
  type: string
  status: string
  at: string
  actor: { name: string | null; role: string | null }
}

export type TrackingResult = {
  confirmationCode: string
  status: string
  modifiedByTerminal: boolean
  updatedAt: string | null
  terminal: { id: string | null; name: string | null; address: string | null }
  window: { start: string; end: string } | null
  requestedStartAt: string | null
  // The terminal's reason when the request was denied.
  denialReason?: string | null
  // The Terminal Operator's note on a No Show, a cancel by the terminal, or a reschedule, if they wrote one.
  terminalNote?: { kind: 'NO_SHOW' | 'CANCELLED' | 'RESCHEDULED'; note: string; at: string | null } | null
  twicEscortRequired: boolean | null
  driver: { name: string | null }
  equipment: string[]
  cargoUnits: TrackingCargoUnit[]
  history: TrackingHistoryEntry[]
  matchedCargoUnitIDs?: string[]
}

export class TrackingNotFoundError extends Error {}

export async function trackReservation(code: string, factor: string): Promise<TrackingResult> {
  let response: Response
  try {
    response = await fetch(TRACK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: code.trim().toUpperCase(), factor: factor.trim().toUpperCase() }),
    })
  } catch {
    throw new Error("We couldn't reach the tracking service. Check your connection and try again.")
  }

  const body = await response.json().catch(() => ({}))
  if (response.status === 404) {
    throw new TrackingNotFoundError(body?.message || "We couldn't find a reservation matching those details.")
  }
  if (!response.ok) {
    throw new Error(body?.message || 'Something went wrong. Please try again.')
  }
  return body as TrackingResult
}
