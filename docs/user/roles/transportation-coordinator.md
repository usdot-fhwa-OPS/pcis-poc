# Transportation Coordinator Guide

In PCIS, **Transportation Coordinator** refers to any user registered as a **Trucking Operator**, **Rail Operator**, or **Third Party Logistics Provider**. Coordinators accept pick-up assignments from BCOs, reserve pick-up slots, and confirm completed pick-ups.

## Home

**Home** greets you by name, shows today's date, and displays metrics for **Accepted**, **Pending**, and **Declined** assignments, **Today's Pickups**, and **Late Responses**.

Click **View full analytics ->** to open [Analytics](#analytics). Below the metrics is the same three-tab table shown on [Cargo Reservations](#cargo-reservations).

![Transportation Coordinator Home page](../assets/images/transportation-coordinator-home.png)

## Cargo Reservations

Manage your assigned cargo units across three tabs:

| Tab | Contents |

| --- | --- |

| **Upcoming** | Units assigned to you by a BCO awaiting your approval or denial. |

| **Ongoing** | Accepted units, from `Pending Reservation` through `Late for Pick Up`. |

| **Completed** | Units you have marked `Picked Up`. |

![Transportation Coordinator Cargo Reservations page](../assets/images/transportation-coordinator-cargo-reservations.png)

### Approve or Deny an Assignment

1. On the **Upcoming** tab, find the unit.

2. Click **Approve** to accept the job. Status changes to `Pending Reservation` and the unit moves to **Ongoing**.

3. Click **Deny** to turn down the job. The unit returns to the BCO as `unassigned` and the BCO is notified.

### Reserve a Pick-Up Slot

1. On the **Ongoing** tab, locate a unit in `Pending Reservation` and click **Reserve**.

   - > **TODO:** Verify whether **Reserve** can ever be disabled due to `On-Ship` status (BCO assignment already requires `On-Dock`, which is irreversible). Remove this note if unreachable.

2. In **Reserve Cargo Unit Pick-Up**, select a date (today or later) and pick a time under **Select time**.

3. Click **Reserve**.

   - If the terminal has reached its daily limit for that date, you will see *"Terminal at capacity (Limit N per day). Please try a different date."* Choose another date and try again.

   - Otherwise, status changes to `Pending Reservation Approval` and both the Terminal Operator and BCO are notified.

Once the Terminal Operator approves the slot, status changes to `Pending Pick Up` and the **TWIC** column indicates whether a TWIC escort is required.

### Modify a Reserved Slot

1. On the **Ongoing** tab, find a unit in `Pending Pick Up` or `Late for Pick Up`.

2. Click the pencil icon under **Modify Reservation**.

3. Choose a new date and time and submit.

Status changes to `Pickup Modification Requested` until the Terminal Operator approves or denies the new slot.

### Mark a Unit as Picked Up

1. On the **Ongoing** tab, locate a unit in `Pending Pick Up` or `Late for Pick Up`.

2. Check **Mark as Picked Up**.

Status changes to `Picked Up` and the unit moves to the **Completed** tab.

> **Tip:** Click **Contact** on any row to email the BCO.

## Analytics

Displays the Home metrics plus **Turnaround Response Time** (how quickly you respond to assignments) and a **Pickup Calendar Heatmap** showing pick-ups by day.

![Transportation Coordinator Analytics page](../assets/images/transportation-coordinator-analytics.png)

## Notifications

Click the bell icon in the header to open **Notifications**. You are notified when:

- A BCO assigns you a cargo unit.

- The Terminal Operator approves or denies your reservation.

- A unit is marked `Late for Pick Up`.