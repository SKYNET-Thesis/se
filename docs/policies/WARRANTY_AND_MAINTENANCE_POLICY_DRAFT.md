# VISTA Warranty & Maintenance Policy — DRAFT TEMPLATE

> **STATUS: DRAFT. NOT APPROVED. NOT A WARRANTY.** This is a template for the owner to complete and approve. Every commercial or legal term that has not been confirmed by the owner is marked `PENDING_OWNER_POLICY_APPROVAL`. Until the owner approves this document, VISTA makes **no promise** of free repair, free replacement, a response time or a warranty period, and the software shows warranty status as **UNKNOWN** for every device.
>
> Nothing here assumes that VISTA manufactured the SO-101. The SO-101 arms are third-party hardware; who warrants them (the manufacturer, a supplier or reseller, or nobody) is a fact to be recorded per purchase, not assumed.

## 1. Four different things — keep them apart

| # | Kind of cover | Who provides it | What it is | Status |
|---|---|---|---|---|
| A | **Manufacturer warranty** | The manufacturer of the arm / servo / controller | Their repair-or-replace terms for hardware defects | `PENDING_OWNER_POLICY_APPROVAL` (manufacturer name and terms not confirmed) |
| B | **Supplier / reseller warranty** | Whoever sold the hardware to the school | Terms in the sales contract or invoice | `PENDING_OWNER_POLICY_APPROVAL` (per-sale; not known to VISTA) |
| C | **VISTA software support** | VISTA (web platform, Desktop station, Edge agent) | Fixing defects in VISTA software, answering how-to questions | `PENDING_OWNER_POLICY_APPROVAL` (scope, hours, channel) |
| D | **Maintenance / technical assistance** | VISTA or a named partner | Diagnosis help, calibration help, preventive checks | `PENDING_OWNER_POLICY_APPROVAL` (included or paid; who performs it) |

A support request in the platform (see *Technical Support Guide*) is a **report**, not a warranty claim. Whether the problem is covered by A, B, C or D is decided under this policy after approval.

## 2. Terms to be completed by the owner

| Field | Value |
|---|---|
| Warranty / support provider (legal entity, contact) | `PENDING_OWNER_POLICY_APPROVAL` |
| Applies to which products (SO-101 arms, controller boards, Ubuntu Edge computers, VISTA software) | `PENDING_OWNER_POLICY_APPROVAL` |
| Start date rule (delivery date / invoice date / commissioning date) | `PENDING_OWNER_POLICY_APPROVAL` |
| Duration (per product kind) | `PENDING_OWNER_POLICY_APPROVAL` |
| Eligible defects (manufacturing / material defects, DOA, …) | `PENDING_OWNER_POLICY_APPROVAL` |
| Exclusions (physical damage, liquid, unauthorised modification, wrong power supply, overload, use outside the VISTA safety guard, normal wear of consumables, …) | `PENDING_OWNER_POLICY_APPROVAL` |
| Maintenance coverage (preventive checks, recalibration, firmware, consumables such as cables) | `PENDING_OWNER_POLICY_APPROVAL` |
| Responsibilities of the school (storage, power, supervised use, keeping serial numbers and invoices, reporting promptly) | `PENDING_OWNER_POLICY_APPROVAL` |
| Responsibilities of the provider | `PENDING_OWNER_POLICY_APPROVAL` |
| Fault-reporting channel | Platform: School Admin → **Device support**. Other channels (e-mail, phone): `PENDING_OWNER_POLICY_APPROVAL` |
| Target first-response and resolution times | `PENDING_OWNER_POLICY_APPROVAL` — **no time is promised in this draft** |
| Repair / replacement workflow (who ships, who pays shipping, loan units, replacement terms) | `PENDING_OWNER_POLICY_APPROVAL` |
| Escalation path (second line, owner, manufacturer) | `PENDING_OWNER_POLICY_APPROVAL` |
| Expiry and renewal | `PENDING_OWNER_POLICY_APPROVAL` |
| Data handling (what the ticket may contain, retention period, who may read it, deletion on request) | Technical behaviour is in §5; retention period and legal basis `PENDING_OWNER_POLICY_APPROVAL` |
| Limitation of liability, governing law, dispute handling | `PENDING_OWNER_POLICY_APPROVAL` (legal review required) |

## 3. Evidence a school should provide when reporting a fault

Plain-language description; device name as shown in *Edge devices*; what was being done; whether the problem repeats; photos or a short video **kept in the school's own storage and referenced in the message** (the platform does not accept file uploads); the device serial number and invoice reference **if the school wants them considered for warranty** (never passwords, enrollment codes or keys).

## 4. Review and response procedure (proposed, not yet approved)

1. School Admin submits *Report an issue* → status **OPEN**.
2. A VISTA support operator takes it (**IN_PROGRESS**), may ask for information (**WAITING_FOR_USER**), and records the outcome (**RESOLVED**).
3. The school confirms or reopens; the request is then **CLOSED**. History is kept (append-only).
4. If a hardware defect is suspected, the operator checks the supplier/manufacturer paperwork and — only after verifying it — records the warranty status of that device (**ACTIVE / EXPIRED / NOT_COVERED**). Without a verified record the status stays **UNKNOWN**.

## 5. What the software guarantees today (this is implemented, not a policy promise)

* Warranty status is **UNKNOWN** unless a System Administrator wrote a record; the database refuses an `ACTIVE/EXPIRED/NOT_COVERED` record without a verifier and timestamp. It is **never inferred** from the enrollment date.
* Students cannot see or create device support requests. A School Admin sees only their own school's devices and requests; another school gets "not found".
* Messages are plain text, length-limited and rate-limited; no file upload; the API never returns credentials, enrollment codes or key material.
* Every status change and message is recorded in an append-only history.

## 6. Approval

| Role | Name | Decision | Date |
|---|---|---|---|
| Owner | `PENDING_OWNER_POLICY_APPROVAL` | | |
| Legal review | `PENDING_OWNER_POLICY_APPROVAL` | | |
