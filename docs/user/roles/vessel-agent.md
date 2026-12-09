# Vessel Agent Guide

The Vessel Agent submits berth requests, uploads cargo manifests, monitors vessel activity, and clears hazardous cargo documentation. You only see your own berth requests and the hazardous cargo associated with them.

## Home

**Home** greets you by name, shows today's date, and provides an **Add New Berth Request** button above your berth requests table (the same table shown on [Berth Reservations](#berth-reservations)). This role does not have an Analytics page.

![Vessel Agent Home page](../assets/images/vessel-agent-home.png)

## Request Berth

Submit a new berth request along with the vessel's cargo manifest:

1. Click **Request Berth** in the sidebar (or **Add New Berth Request** on Home).

2. Enter the **Vessel Name**.

3. Select the **Requested Terminal**. The terminal's phone number and email appear below the dropdown.

4. Choose the **Estimated Arrival** and **Estimated Departure** dates and times (past dates are disabled).

5. Under **Manifest File**, upload the cargo manifest (`.csv`). A check mark appears once uploaded; click **Change file** to replace it. See the [Cargo Manifest CSV Specification](../reference/cargo-manifest-csv.md) for formatting requirements.

6. Under **Additional Services**, select any required services: `Fuel`, `Food`, `Water`, `Crew Services`, or `Waste Disposal`.

7. Click **Submit Berth Request** (disabled until a manifest is uploaded).

8. Review the summary, then click **Modify Request** to make edits or **Confirm and Submit** to send it.

9. Click **Done** on the confirmation dialog.

If the manifest fails validation, an error message lists each issue. Fix the CSV file and resubmit.

![Request Berth page](../assets/images/vessel-agent-request-berth.png)

## Berth Reservations

Lists your berth requests across four tabs: **Requested**, **Modification Requested**, **Ongoing**, and **Completed**. Columns include **Vessel ID**, **Terminal**, **Arrival (ETA)**, **Departure (ETD)**, **Date Requested**, **Berth Assignment**, and **ATA** / **ATD** once entered by the Terminal Operator.

- **Modify:** Click **Modify**, update the request, and click **Confirm and Submit**. Modified requests move to **Modification Requested**.

- **Cancel:** Click **Delete**, then confirm with **Yes**.

- **Contact:** Click **Contact** to reach the terminal.

![Vessel Agent Berth Reservations page](../assets/images/vessel-agent-berth-reservations.png)

## Vessel Activity

Tracks your vessels across three tabs: **All Vessel Activity**, **Inbound Vessels** (no ATA yet), and **Outbound Vessels** (arrived, no ATD yet).

- Use the filter chips and **Search vessels...** to narrow results.

- Check **Include Archived Items** to include vessels that have already departed.

![Vessel Agent Vessel Activity page](../assets/images/vessel-agent-vessel-activity.png)

## Hazardous Cargo

Lists hazardous cargo from your approved berth requests, with tiles for **Total Hazmat Cargo**, **Documentation Present**, and **Documentation Missing**.

![Vessel Agent Hazardous Cargo page](../assets/images/vessel-agent-hazardous-cargo.png)

### Clear a Non-Compliant Unit

1. Find a unit whose **Documentation Status** is `Non-Compliant` and click **View**.

2. Confirm that all required hazmat documents are present.

3. Check **Documents Checked**.

The footer updates to *"Documentation verified · Compliant"*, and the unit is added to the Terminal Operator's **Upcoming Cargo** table as `On-Ship` and `unassigned`. From there, it follows the standard cargo workflow. (The [BCO](./bco.md#hazardous-cargo) can also complete this step.)

## Notifications

> **TODO:** Verify whether Vessel Agents receive in-app notifications (e.g., when a Terminal Operator approves or denies a berth request) and document the triggers here.