# PCIS User Documentation

Welcome to the Port Cargo Information System (PCIS) documentation. PCIS coordinates berth scheduling, cargo manifest ingestion, hazardous cargo compliance, and pick-up reservations across terminal stakeholders.

## Getting Started

- [Getting Started](./getting-started.md) — Signing in, registering an account, resetting your password, and navigating the app.
- [End-to-End Workflow](./end-to-end-workflow.md) — Full cargo lifecycle from berth request to final pick-up, including the reservation status diagram.

## Role Guides

Your role is selected during registration and controls which pages appear in your sidebar.

| Role | Description | Guide |
| --- | --- | --- |
| **Terminal Operator** | Sets terminal capacity, approves berths and pick-up reservations, and tracks vessel and dock activity. | [Terminal Operator Guide](./roles/terminal-operator.md) |
| **Beneficiary Cargo Owner (BCO)** | Owns cargo units, clears hazardous documentation, assigns coordinators, and tracks shipments. | [BCO Guide](./roles/bco.md) |
| **Transportation Coordinator** | Trucking Operators, Rail Operators, and Third Party Logistics Providers who accept jobs, reserve slots, and confirm pick-ups. | [Transportation Coordinator Guide](./roles/transportation-coordinator.md) |
| **Vessel Agent** | Submits berth requests, uploads cargo manifests, tracks vessel activity, and clears hazardous documentation. | [Vessel Agent Guide](./roles/vessel-agent.md) |

## Reference

- [Cargo Manifest CSV Specification](./reference/cargo-manifest-csv.md) — Column definitions, formatting rules, validation errors, and sample CSV.
- [Reservation Statuses & Notifications](./reference/reservation-statuses.md) — Status definitions, ownership, and notification triggers by role.