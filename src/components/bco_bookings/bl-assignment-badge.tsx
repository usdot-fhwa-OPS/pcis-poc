import { Badge } from "../ui/badge";
import { cn } from "../../lib/utils";
import { BADGE_SHAPE } from "../cargo/cargo-badge-styles";
import type { BlAssignmentStatus } from "./bill-of-lading-client";

const STYLES: Record<BlAssignmentStatus, { label: string; color: string }> = {
  PENDING: { label: "Pending", color: "bg-blue-50 hover:bg-blue-50/80 text-blue-700" },
  ACCEPTED: { label: "Accepted", color: "bg-green-50 hover:bg-green-50/80 text-green-600" },
  DECLINED: { label: "Declined", color: "bg-red-50 hover:bg-red-50/80 text-red-700" },
};

// A Transportation Coordinator's answer to a Bill of Lading assignment.
export function BlAssignmentBadge({ status }: { status: BlAssignmentStatus }) {
  const style = STYLES[status] ?? STYLES.PENDING;
  return <Badge className={cn(BADGE_SHAPE, style.color)}>{style.label}</Badge>;
}
