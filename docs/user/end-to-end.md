# End-to-End Workflow

A cargo unit moves through PCIS across all four roles: a Vessel Agent requests a berth and supplies the manifest, the Terminal Operator approves the berth and moves cargo from ship to dock, and the BCO, Transportation Coordinator, and Terminal Operator hand off each unit until pick-up is complete.

> **Note:** **Transportation Coordinator** is the app's umbrella term for users registered as a **Trucking Operator**, **Rail Operator**, or **Third Party Logistics Provider**.

## Lifecycle Overview

| Step | Role | Page | Action | Result |
| --- | --- | --- | --- | --- |
| 1 | [Terminal Operator](./roles/terminal-operator.md) | Capacity Planning | Set maximum terminal capacity and any temporary capacity limits. | Daily pick-up limit is enforced. |
| 2 | [Vessel Agent](./roles/vessel-agent.md) | Request Berth | Submit a berth request with a [cargo manifest (`.csv`)](./reference/cargo-manifest-csv.md). | Berth request appears as `Requested`. |
| 3 | [Terminal Operator](./roles/terminal-operator.md) | Berth Reservations | Approve the request and assign a berth. | Request becomes `Approved`; the system automatically loads non-hazardous units into **Upcoming Cargo** and hazardous units into **Hazardous Cargo**. |
| 4 | [Terminal Operator](./roles/terminal-operator.md) | Berth Reservations / Vessel Activity | Record the vessel's actual arrival (**ATA**) when it docks, and actual departure (**ATD**) when it leaves. | Request moves to **Completed** once both ATA and ATD are entered. |
| 5 | [Terminal Operator](./roles/terminal-operator.md) | Upcoming Cargo | Change a unit's status from `On-Ship` to `On-Dock`. | Unit becomes eligible for coordinator assignment. |
| 6 | [BCO](./roles/bco.md) | Cargo Reservations | Assign a Transportation Coordinator to the unit. | `unassigned` -> `Pending Transportation Coordinator Approval` |
| 7 | [Transportation Coordinator](./roles/transportation-coordinator.md) | Cargo Reservations | Approve the assignment. | -> `Pending Reservation` |
| 8 | [Transportation Coordinator](./roles/transportation-coordinator.md) | Cargo Reservations | Reserve a pick-up date and time. | -> `Pending Reservation Approval` |
| 9 | [Terminal Operator](./roles/terminal-operator.md) | Cargo Reservations | Approve the reservation and specify whether a TWIC escort is required. | -> `Pending Pick Up` |
| 10 | [Transportation Coordinator](./roles/transportation-coordinator.md) | Cargo Reservations | Mark the unit as picked up. | -> `Picked Up`; unit moves to the **Completed** tab. |
| 11 | [Vessel Agent](./roles/vessel-agent.md) or [BCO](./roles/bco.md) | Hazardous Cargo | Open a `Non-Compliant` hazardous unit and check **Documents Checked**. | Unit becomes `Compliant` and is added to **Upcoming Cargo** as `On-Ship` and `unassigned`. |
| 12 | All | — | Repeat steps 5–10 for the newly cleared hazardous unit. | Hazardous unit is picked up. |

## Cargo Unit Reservation Status Flow

The diagram below tracks each unit's **Reservation Status** once it is in **Upcoming Cargo**. A denial at any approval step clears the assigned Transportation Coordinator and returns the unit to `unassigned`, requiring the BCO to assign a coordinator again.

```mermaid
stateDiagram-v2
  state "unassigned" as unassigned
  state "Pending Transportation Coordinator Approval" as pendingCoordinatorApproval
  state "Pending Reservation" as pendingReservation
  state "Pending Reservation Approval" as pendingReservationApproval
  state "Pending Pick Up" as pendingPickUp
  state "Pickup Modification Requested" as pickupModificationRequested
  state "Late for Pick Up" as lateForPickUp
  state "Picked Up" as pickedUp

  [*] --> unassigned
  unassigned --> pendingCoordinatorApproval: BCO assigns coordinator
  pendingCoordinatorApproval --> unassigned: Coordinator denies
  pendingCoordinatorApproval --> pendingReservation: Coordinator approves
  pendingReservation --> pendingReservationApproval: Coordinator reserves slot
  pendingReservationApproval --> unassigned: Terminal Operator denies
  pendingReservationApproval --> pendingPickUp: Terminal Operator approves
  pendingPickUp --> pickupModificationRequested: Coordinator modifies slot
  lateForPickUp --> pickupModificationRequested: Coordinator modifies slot
  pickupModificationRequested --> pendingPickUp: Terminal Operator approves
  pickupModificationRequested --> unassigned: Terminal Operator denies
  pendingPickUp --> lateForPickUp: Terminal Operator marks late
  pendingPickUp --> pickedUp: Coordinator marks picked up
  lateForPickUp --> pickedUp: Coordinator marks picked up
  pickedUp --> [*]
```

For full status definitions and notification rules, see [Reservation Statuses & Notifications](./reference/reservation-statuses.md).