# DC Standby Power System — Engineering Specification

**Project:** Remote Substation — 108 VDC Standby Power System
**Title:** DC Uninterruptible Power Supply Specification (Charger, Battery, Distribution)
**Document Number:** SUB-108VDC-ESP
**Revision:** 0 (Draft — for eBatt.ai workflow testing)
**Date:** 2026-09-21

> This document is a synthetic test fixture used to exercise the eBatt.ai IEEE 485 battery
> sizing workflow end-to-end. It follows the structure of a real procurement specification
> (see the reference document in this folder, `P4500S Redundant Enclosed System Spec. rev.3`)
> but deliberately withholds the calculated battery capacity (Ah) and charger current rating —
> those are the outputs the bidder/tool is required to produce and submit per §10.1.

## Revision History

| Rev | Date | Description | Prepared By |
|---|---|---|---|
| 0 | 2026-09-21 | Initial draft for workflow testing | — |

---

## 1.0 Scope of Supply

This specification defines the minimum requirements for a stationary 108 VDC standby power
system for an unmanned, remote electrical substation, comprising:

- Two (2) independent battery chargers (rectifiers), designated System A and System B
- Four (4) VRLA battery strings (two per charger)
- Integrated DC distribution, protection, and bus-tie switchgear
- Local and remote monitoring/alarm equipment

The system shall supply continuous, reliable DC power to substation protection, control, and
communication loads, and shall ride through loss of either AC source, either charger, or up to
one battery string without loss of the connected load.

## 2.0 Applicable Standards

| Standard | Title / Scope |
|---|---|
| IEEE 485-2020 | Recommended Practice for Sizing Lead-Acid Batteries for Stationary Applications (governing sizing methodology for this project) |
| IEEE 1188 (latest) | Recommended Practice for Maintenance, Testing, and Replacement of VRLA Batteries |
| IEEE 1375 (latest) | Guide for the Protection of Stationary Battery Systems |
| IEEE 946 (latest) | Recommended Practice for the Design of DC Auxiliary Power Systems (extended to substation application) |
| NEMA PE 5 | Utility Type Battery Chargers |
| ANSI/IEEE C37.90 | Surge Withstand Capability (SWC) |
| UL 1012 | Power Units Other Than Class 2 |
| IEC 60896-21/22 | Stationary VRLA Batteries — General/Test Requirements & Design |

Chargers approved only to UL 1236 or UL 1564 (motive-power/household charger standards) are
not acceptable.

## 3.0 Site & Environmental Conditions

- Location: unmanned, remote substation
- Installation: indoors, non-air-conditioned building/enclosure
- Ambient temperature range: **15°C to 30°C**, year-round
- Humidity, altitude, seismic zone: not yet specified — **confirm with site data before final
  design** (flagged in §11)
- No routine local operator presence; all critical status must be visible remotely (see §9)

## 4.0 System Architecture & Redundancy

The system consists of two electrically and physically independent halves:

- **System A:** Charger A, independent AC feed A, Battery String A1 + String A2 (parallel)
- **System B:** Charger B, independent AC feed B, Battery String B1 + String B2 (parallel)

Systems A and B are connected to a common DC load bus through a **normally closed (NC),
manually operable, load-rated bus-tie switch**. Under normal conditions all four strings and
both chargers operate in parallel across the common bus.

**Design intent:** either System A or System B, on its own, shall be capable of being
electrically isolated and physically removed from site while the remaining system continuously
supplies the full connected load. See §7.6 and Appendix B for the full performance matrix
this drives.

Each charger/battery half shall be independent up to the bus-tie switch — no shared AC
source, no shared control wiring, no common-mode single point of failure between System A and
System B.

## 5.0 Battery Charger (Rectifier) Requirements

### 5.1 General

a) Chargers shall be constant-voltage, current-limiting, solid-state (SCR or high-frequency
   switch-mode), with temperature-compensated float voltage referenced to a battery
   temperature probe.

b) Chargers A and B shall be of identical design and rating.

c) Each charger shall independently be capable of supplying the full connected standing load
   (2500 W) indefinitely while simultaneously recharging its associated battery strings.

d) Operating temperature: 15°C to 30°C indoors, no forced cooling assumed available beyond
   natural convection.

### 5.2 AC Input

a) Charger A and Charger B shall each be fed from a fully independent AC source (separate
   feeders/circuits), such that loss of one AC source does not affect the other charger.

b) AC input voltage, phase count, and frequency: **to be confirmed against site single-line
   diagram** (flagged in §11).

### 5.3 DC Output & Regulation

a) Output voltage shall be temperature-compensated based on battery temperature.

b) Static regulation: ±0.5% RMS output voltage across 0–100% load, for ±10% input voltage
   variation.

c) Ripple: ≤1% RMS of nominal DC output voltage, measured into a resistive load, with the
   charger capable of operating without a battery connected.

d) Continuous output current rating shall be determined by calculation (§10.1) as the greater
   of:
   - current required to supply the full 2500 W standing load, plus
   - current required to recharge the associated battery strings from 1.85 Vpc (fully
     discharged) to 95% of rated capacity within **24 hours**, per the battery manufacturer's
     maximum recommended recharge current, per NEMA PE 5.

### 5.4 Float & Equalize

a) Float voltage shall be set per the VRLA battery manufacturer's published recommendation for
   the site's ambient temperature range, temperature-compensated.

b) VRLA batteries typically do not require a scheduled equalize charge — confirm with the
   selected battery manufacturer's data sheet. If equalize capability is provided, it shall be
   selectable (enable/disable) and independently timed per charger.

### 5.5 Redundancy & Load Sharing

a) Chargers A and B shall share load current without any common circuit or control wiring
   between them (no single point of failure).

b) Loss of either charger shall not cause a DC bus voltage transient exceeding the connected
   equipment's rated tolerance; the surviving charger and/or batteries shall assume the full
   load without interruption.

## 6.0 Battery Requirements

### 6.1 General / Chemistry

Batteries shall be Valve-Regulated Lead-Acid (VRLA), sealed, non-spillable, with a
manufacturer-rated design life of **10 years at 20°C** (or equivalent Eurobat/IEC 60896-21
classification). Given the site's upper ambient of 30°C, the bidder shall additionally state
the manufacturer's derated life expectancy at 30°C sustained ambient, for information.

### 6.2 Cell / Block Arrangement & String Configuration

- Nominal system voltage: **108 VDC**
- Each string: **9 × 12 V VRLA monobloc blocks in series** (54 cells equivalent per string)
- Four (4) strings total: two strings in parallel per charger (A1/A2, B1/B2)
- End-of-discharge voltage: **1.85 Vpc** (= 99.9 VDC per string), not to be exceeded (i.e. bus
  voltage shall not sag below this point) at any time during the duty cycle, at end of service
  life

### 6.3 Design Life

10 years, VRLA, as stated in §6.1.

### 6.4 Load Profile / Duty Cycle

The battery(ies) in service shall support the duty cycle in **Appendix A** without the DC bus
falling below 1.85 Vpc (99.9 VDC), at end of service life (i.e. after applying the aging
factor in §6.5).

Momentary breaker trip/close currents in Appendix A are assumed values representative of a
typical substation protection & control load list (10 feeder breakers). **Confirm actual
feeder count and coil ratings against the project's final P&C schedule** (flagged in §11).

### 6.5 Sizing Methodology & Design Factors

Battery capacity shall be calculated per IEEE 485, using:

| Factor | Value | Basis |
|---|---|---|
| Aging factor | 1.25 | End-of-life capacity allowance — the system must still meet the full duty cycle at 1.85 Vpc after this fade |
| Design margin | 1.15 | Contingency for unforeseen load growth / calculation uncertainty |
| Temperature correction basis | 15°C | Coldest ambient in the site's 15–30°C operating range (capacity-limiting case) |
| End-of-discharge voltage | 1.85 Vpc | Per §6.2 |

### 6.6 Redundancy Performance Requirements

See Appendix B for the full matrix. In summary:

a) With all four strings and both chargers in service (normal condition), the system shall
   float the connected load with substantial reserve margin.

b) With either System A or System B fully removed from service (charger + both its strings),
   the remaining system's two strings, in parallel, shall support the full duty cycle of
   Appendix A for the full 8 hours, at end of service life.

c) If, in addition to (b), one of the two remaining strings also fails or is removed, the
   single remaining string shall support the full duty cycle of Appendix A for **4 hours**
   (half the specified runtime) at end of service life. Performance beyond this second
   contingency is outside the design basis.

d) The failure of one string in a parallel pair shall not prevent the surviving string from
   delivering its full rated share of the load (i.e. strings shall not depend on each other's
   health to perform to (b) and (c) above).

## 7.0 DC Distribution & Protection

### 7.1 Bus Configuration

Two independent DC buses (System A, System B) joined by a single normally closed, manually
operable, load-break-rated bus-tie switch. The switch shall be key-lockable in the open
position to permit safe isolation of either system for maintenance/removal without
de-energizing the load.

### 7.2 Protective Devices

a) Each battery string shall have its own DC-rated fuse or breaker at the string terminals,
   sized to protect against string short-circuit while not nuisance-tripping under the
   momentary duty-cycle loads of Appendix A.

b) Each charger output shall have a DC-rated breaker, coordinated with the charger's
   current-limit setting and the worst-case battery short-circuit contribution.

c) All breakers shall be 2-pole, with interrupting capacity coordinated against the worst-case
   combined battery + charger short-circuit current at the point of application.

### 7.3 Battery Disconnect / Isolation

Each string shall have a lockable maintenance disconnect to permit isolation of a single
string without de-energizing the other string on the same charger or the DC bus.

## 8.0 Monitoring, Alarms & Communications

### 8.1 Local

- Interactive local display (LCD or equivalent), password-protected, showing simultaneous
  voltage and current (no toggle-only display)
- Per-charger and per-string ammeters (four string currents must be individually visible, to
  detect an open or unbalanced string before it becomes a second contingency)
- Battery temperature indication

### 8.2 Remote / SCADA

Given the unmanned, remote nature of the site, alarm visibility must not depend solely on a
communications link:

a) All critical alarms (see list below) shall be hardwired as dedicated form-C dry contacts to
   the station RTU/SCADA, in addition to —

b) Full telemetry (voltages, currents, temperatures, alarm status) available via Modbus
   RTU/TCP.

### 8.3 Minimum Alarm List

- AC fail — System A / System B (separate indications)
- Charger fail — A / B
- DC bus high volts / DC bus low volts
- Ground fault, positive and negative (DC systems at this site are ungrounded/floating)
- String current imbalance / open-string (per string)
- Battery on discharge
- Battery high temperature (see §11 — thermal runaway protection)
- Bus-tie switch open (loss of tie between System A and System B)

## 9.0 Documentation & Test Requirements

### 9.1 Design Submittals

The bidder/supplier shall submit, for approval prior to manufacture:

a) A complete **IEEE 485 battery sizing calculation** (this is the primary deliverable this
   specification is testing) covering the duty cycle of Appendix A, the factors of §6.5, and
   demonstrating compliance with §6.6(b) and (c), showing the resulting minimum battery
   capacity (Ah) per string.

b) Charger current rating calculation per §5.3(d).

c) Single-line diagram, protection coordination study, and general arrangement drawings.

### 9.2 Factory Acceptance Testing

- Full load bank test of each charger to rated output
- Verification of float/equalize voltage set points and temperature compensation
- Verification of load sharing between Chargers A and B
- Alarm point-to-point functional test

### 9.3 Commissioning / Site Acceptance

- Battery capacity (discharge) test on at least one string per system, witnessed, compared
  against the IEEE 485 calculation of §9.1(a)
- Verification of bus-tie switch operation and isolation of each system with the load
  remaining continuously supplied
- End-to-end SCADA/RTU alarm verification

---

## Appendix A — Duty Cycle / Load Profile

| Period | Time | Duration | Load | Basis |
|---|---|---|---|---|
| 1 | 0:00–0:01 | 1 min | 2500 W standing + 10 breakers × 5 A momentary trip | Simultaneous fault clearing on loss of AC |
| 2 | 0:01–8:00 | ~7 hr 59 min | 2500 W standing | Continuous protection/control/comms load |
| 3 | 7:59–8:00 | 1 min | 2500 W standing + 10 breakers × 10 A momentary close | System restoration / reclose |

Battery(ies) shall not permit the DC bus to fall below 1.85 Vpc at any point across this
profile, at end of service life, in every configuration of Appendix B.

## Appendix B — Redundancy / Failure Mode Performance Matrix

| Case | Equipment in service | Required performance |
|---|---|---|
| Normal | 2 chargers + 4 strings, common bus via NC tie | Continuous float supply, full reserve margin |
| N-1 (single contingency) | 1 charger + its 2 strings (other system fully removed/failed) | Full Appendix A duty cycle for 8 hours to 1.85 Vpc, at EOL |
| N-2 (double contingency) | 1 charger + 1 string | Full Appendix A duty cycle for 4 hours to 1.85 Vpc, at EOL |
| Beyond N-2 | — | Outside design basis; not required |

---

## 11.0 Open Items / Assumptions Requiring Confirmation

The following are stated as reasonable engineering assumptions to keep this specification
complete and testable; a real procurement would confirm each against site-specific data:

1. **AC input characteristics** (voltage, phase, frequency) for Chargers A and B — §5.2(b)
2. **Feeder breaker count and trip/close coil ratings** used in the Appendix A duty cycle —
   currently assumed at 10 breakers, 5 A trip / 10 A close
3. **Charger recharge time** — assumed 24 hours to 95% SOC while carrying full standing load
   (§5.3(d)); confirm against operational tolerance for a second outage during recharge
4. **Site humidity, altitude, and seismic category** — not yet specified
5. **VRLA thermal runaway protection** — recommend a battery high-temperature alarm/disconnect
   in addition to temperature-compensated float charging, given the 30°C upper ambient and
   non-air-conditioned installation (added to §8.3, not otherwise detailed here)
6. **Spares & remote-site logistics** — given the remote/unmanned location, consider requiring
   a spares kit (fuses, one spare monobloc block per string type) and extended lead-time
   provisions; not included as a hard requirement in this draft

