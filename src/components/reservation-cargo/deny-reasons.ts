// The reasons a Terminal Operator picks from when denying a request. PLACEHOLDER list: POV will send the real one,
// and only this array changes. The code is saved for KPIs; the label (or the "Other" text) is what the
// Transportation Coordinator and guests see. Codes: capital letters, digits and underscores.
export const DENY_REASONS = [
  { code: "NO_EQUIPMENT", label: "No equipment available at the requested time" },
  { code: "TERMINAL_CLOSED", label: "The terminal is closed at the requested time" },
  { code: "CARGO_NOT_READY", label: "The cargo isn't ready for pickup" },
  { code: "INCOMPLETE_REQUEST", label: "The request is missing information" },
] as const;

export const OTHER_REASON_CODE = "OTHER";
