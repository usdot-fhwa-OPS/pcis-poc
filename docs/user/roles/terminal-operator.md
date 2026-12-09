# Terminal Operator Guide

The Terminal Operator manages daily terminal operations: configuring pick-up capacity, approving berth and cargo reservations, tracking vessels, and moving unloaded cargo from ship to dock.

## Home

**Home** is the default landing page after sign-in. It greets you by name, displays today's date, and summarizes key metrics:

- **Terminal Capacity:** Reservations booked today against the daily limit.
- **Approvals Awaiting:** Pick-up reservations waiting for your decision.
- **Arriving Today:** Containers expected today.
- **Container Status Distribution:** Chart of units grouped by status.

Click **View full analytics ->** to open the [Analytics](#analytics) page. Below the metrics is the same four-tab table shown on [Cargo Reservations](#cargo-reservations).

![Terminal Operator Home page](../assets/images/terminal-operator-home.png)

## Capacity Planning

Capacity limits how many pick-up reservations Transportation Coordinators can book per day. When a date reaches capacity, coordinators see *"Terminal at capacity"* and must pick another date.

![Capacity Planning page](../assets/images/terminal-operator-capacity-planning.png)

### Set Maximum Terminal Capacity

1. Next to **Maximum Terminal Capacity**, click **(Update)**.
2. Enter the maximum number of reservations per day.
3. Click **Save**.

### Add a Temporary Capacity

Use temporary capacity to lower the daily limit during events like maintenance. When multiple limits apply to the same day, the lowest limit takes precedence.

1. Click **Add Temporary Capacity**.
2. Enter the **Terminal Capacity** (reservations per day).
3. Select the **Start** and **End** date and time.
4. Choose a **Repeats** schedule: `Never`, `Daily`, `Weekdays`, `Weekends`, `Weekly`, `Biweekly`, `Monthly`, `Every 3 months`, `Every 6 months`, `Yearly`, or `Custom` (which lets you configure a `Daily`, `Weekly`, `Monthly`, or `Yearly` frequency).
5. Choose a **Reason**: `Maintenance`, `Equipment Malfunction`, `Labor Shortage`, or `Other` (enter custom text).
6. Click **Save**. The entry appears in the table.

To modify or remove a temporary capacity entry, use **Edit** or **Delete** in the table's **Actions** column.

## Berth Reservations

Lists all berth requests submitted by Vessel Agents across four tabs:

| Tab | Contents |
| --- | --- |
| **Requested** | New requests awaiting approval or denial. |
| **Modification Requested** | Requests modified by the Vessel Agent after submission. |
| **Ongoing** | Approved requests still missing an ATA or ATD. |
| **Completed** | Denied requests, and approved requests with both ATA and ATD recorded. |

![Terminal Operator Berth Reservations page](../assets/images/terminal-operator-berth-reservations.png)

### Set Berth Availability

1. Click **Set Berth Availability**.
2. Enter the name of each berth at the terminal.
3. Click **Enter Berth Availability**. Configured berths appear as options when approving requests.

### Approve or Deny a Berth Request

1. On the **Requested** or **Modification Requested** tab, locate the request.
2. **To approve:** Click **Approve**, select a berth under **Select Berth Assignment**, and click **Approve Request**.
3. **To deny:** Click **Deny**, add an optional comment, and click **Deny Request**.

> **Note:** Approving a berth request automatically imports its cargo manifest into PCIS. Non-hazardous units appear in **Upcoming Cargo**, and hazardous units appear in **Hazardous Cargo**.

### Enter ATA and ATD

1. On the **Ongoing** tab, click **Enter ATA** for the vessel.
2. Select the actual arrival date and time, then click **Save**.
3. When the vessel departs, click **Enter ATD**, select the actual departure date and time, and click **Save**. (**Enter ATD** remains disabled until an ATA is saved.)

Once both timestamps are recorded, the request moves to **Completed**.

## Hazardous Cargo

Displays every hazardous cargo unit across all vessels. Summary tiles at the top show **Total Hazmat Cargo**, **Documentation Present** (compliant), and **Documentation Missing** (non-compliant).

The table lists **Cargo Unit**, **Vessel**, **Hazmat Class**, **UN Number**, and **Documentation Status** (`Compliant` or `Non-Compliant`).

- Click **View** on any row to inspect classification, origin, destination, arrival date, and **Documents Checked** status.
- This view is read-only for Terminal Operators. Only a [Vessel Agent](./vessel-agent.md#hazardous-cargo) or [BCO](./bco.md#hazardous-cargo) can mark **Documents Checked**.

![Terminal Operator Hazardous Cargo page](../assets/images/terminal-operator-hazardous-cargo.png)

## Vessel Activity

Tracks every vessel with a berth request across three tabs:

| Tab | Contents |
| --- | --- |
| **All Vessel Activity** | All active vessels. |
| **Inbound Vessels** | Vessels without an ATA. |
| **Outbound Vessels** | Vessels that have arrived (ATA entered) but have no ATD yet. |

- Filter using the status chips (`All`, `Needs Attention`, `Berth Pending`, `Cleared`) or search via **Search vessels...**.
- Check **Include Archived Items** to display vessels that have both an ATA and ATD.
- You can also record arrival and departure times directly from this page using **Enter ATA** and **Enter ATD**.

![Terminal Operator Vessel Activity page](../assets/images/terminal-operator-vessel-activity.png)

## Available Users

Lists all registered PCIS users with **Full Name**, **Role**, **Organization**, **Email**, **Phone Number**, and **Status** (`verified` once the user confirms their email).

![Available Users page](../assets/images/terminal-operator-available-users.png)

## Upload Manifest

Use this page to upload a cargo manifest (`.csv`) directly without going through a berth request.

1. Drag your `.csv` manifest into the upload area, or click **Browse Files** to select it.
2. A check mark appears below the filename once the upload completes.

See the [Cargo Manifest CSV Specification](../reference/cargo-manifest-csv.md) for required columns, formatting, and validation rules.

![Upload Manifest page](../assets/images/terminal-operator-upload-manifest.png)

## Upcoming Cargo

Lists all non-hazardous units at the terminal as well as hazardous units cleared as `Compliant`. Columns include **Vessel ID**, **Cargo Unit ID**, **Origin**, **BCO**, **BCO Email**, **Transportation Coordinator**, **Transportation Coordinator Email**, **Cargo Status**, and **Flag**.

![Upcoming Cargo page](../assets/images/terminal-operator-upcoming-cargo.png)

### Move a Unit from Ship to Dock

1. Locate the unit (its **Cargo Status** shows `On-Ship`).
2. Click the status and select `On-Dock`.

> **Important:** A unit must be `On-Dock` before a BCO can assign a Transportation Coordinator. Changing a unit to `On-Dock` cannot be reversed.

## Cargo Reservations

Manage pick-up slot requests across four tabs:

| Tab | Contents |
| --- | --- |
| **Requested** | Reservations in `Pending Reservation Approval`. |
| **Modification Requested** | Reservations where the coordinator requested a new date or time. |
| **Ongoing** | Approved reservations in `Pending Pick Up` or `Late for Pick Up`. |
| **Completed** | Units marked `Picked Up`. |

![Terminal Operator Cargo Reservations page](../assets/images/terminal-operator-cargo-reservations.png)

### Approve or Deny a Reservation

1. On the **Requested** tab, locate the unit and click **Approve**.
2. Review the reservation details and indicate whether a **TWIC** (Transportation Worker Identification Credential) escort is required.
3. Click **Approve**. Status changes to `Pending Pick Up`, the unit moves to **Ongoing**, and both the BCO and Transportation Coordinator are notified.
4. To reject the slot instead, click **Deny**. The unit returns to `unassigned` and the BCO must assign a coordinator again.

### Approve or Deny a Modified Reservation

1. On the **Modification Requested** tab, review the **Modified Date and Time Requested**.
2. Click **Approve** to accept the new slot, or **Deny** to return the unit to `unassigned`.

### Mark a Reservation Late

On the **Ongoing** tab, check **Mark as Late for Pick Up** on the unit's row. Status changes to `Late for Pick Up` and both the BCO and Transportation Coordinator are notified.

## Analytics

Displays the full set of Home metrics alongside the **Terminal Capacity Trend** chart and the **Activity Feed Heat Bar**.

![Terminal Operator Analytics page](../assets/images/terminal-operator-analytics.png)

## Notifications

Click the bell icon in the header to view notifications. Terminal Operators are notified when:

- A Transportation Coordinator requests a new pick-up reservation.
- A Transportation Coordinator requests a modified pick-up reservation.

Each notification shows a timestamp and links directly to **Cargo Reservations**.

![Notifications page](../assets/images/terminal-operator-notifications.png)