# Beneficiary Cargo Owner (BCO) Guide

The Beneficiary Cargo Owner (BCO) owns the cargo and assigns Transportation Coordinators to pick it up. You only see cargo units whose manifest row contains your account email in `bcoEmail`.

## Home

**Home** greets you by name, shows today's date, and displays four summary metrics—**Active Shipments**, **On-Time Shipments**, **Delayed Shipments**, and **Assigned Operators**—along with a **Cargo Status Breakdown** chart.

Click **View full analytics ->** to open [Analytics](#analytics). Below the metrics is the same three-tab table shown on [Cargo Reservations](#cargo-reservations).

![BCO Home page](../assets/images/bco-home.png)

## Hazardous Cargo

Lists your hazardous cargo units with summary tiles for **Total Hazmat Cargo**, **Documentation Present**, and **Documentation Missing**.

![BCO Hazardous Cargo page](../assets/images/bco-hazardous-cargo.png)

### Clear a Non-Compliant Unit

1. Click **View** on a unit to open its details. Non-compliant units display a red banner reading *"Non-Compliant — Documentation Missing"*.

2. After confirming that all required hazmat documents are present, check **Documents Checked**.

The unit becomes `Compliant` and is added to the Terminal Operator's **Upcoming Cargo** table as `On-Ship` and `unassigned`. From there, it follows the standard pick-up workflow once moved `On-Dock`. (The [Vessel Agent](./vessel-agent.md#hazardous-cargo) can also perform this step.)

## Cargo Reservations

Tracks your cargo units across three tabs:

| Tab | Contents |

| --- | --- |

| **Upcoming** | Units with no Transportation Coordinator assigned (`unassigned`). |

| **Ongoing** | Units in progress, along with their current Reservation Status. |

| **Completed** | Units marked `Picked Up`, showing **Date Initiated**, **Date Approved**, and **Date Picked Up**. |

![BCO Cargo Reservations page](../assets/images/bco-cargo-reservations.png)

### Assign a Transportation Coordinator

1. On the **Upcoming** tab, locate the unit.

   - If the unit is still `On-Ship`, **Assign** is disabled and hovering shows *"Container still on ship. Cannot assign operator yet."* Wait until the Terminal Operator marks it `On-Dock`.

2. Click **Assign**.

3. Click **Select Transportation Coordinator**, choose a category (**Rail Operators**, **Third Party Logistics Providers**, or **Trucking Operators**), and pick a coordinator by organization.

4. Verify the auto-filled **Transportation Coordinator Email**.

5. Click **Submit**.

Status changes to `Pending Transportation Coordinator Approval`, the unit moves to **Ongoing**, and the coordinator is notified.

### Track and Manage Units

- On the **Ongoing** tab, the **Transportation Coordinator Status** column shows each unit's current status (see [Reservation Statuses](../reference/reservation-statuses.md)). `Late for Pick Up` is highlighted in red.

- **Last Updated** displays when the status last changed.

- Click **Contact** to email the assigned coordinator.

- Click the **flag** icon on any row to mark a unit for follow-up.

- If the Transportation Coordinator or Terminal Operator denies a unit, it returns to the **Upcoming** tab as `unassigned` so you can assign it again.

## Analytics

Displays the Home metrics plus:

- **Transportation Operator Assignment Summary:** Requests sent, accepted, declined, pending, and acceptance rate by operator.

- **Shipment Progress Timeline:** Planned versus actual milestone completion.

![BCO Analytics page](../assets/images/bco-analytics.png)

## Notifications

Click the bell icon in the header to open **Notifications**. As a BCO, you are notified when:

- A Transportation Coordinator denies an assignment.

- A pick-up reservation is requested or modified.

- The Terminal Operator approves or denies a reservation.

- A unit is marked `Late for Pick Up`.

- A unit is marked `Picked Up`.