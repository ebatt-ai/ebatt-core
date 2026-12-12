# ADR-077: Size lithium iron phosphate for a standby duty cycle by ampere-hours, current and low charge

> **TL;DR** ebatt sizes `lithium` as the largest of an ampere-hour check (removed × (1 + m) / (usable × cold × end of life)), a current check (each run of current × (1 + m) over the continuous rating or an entered short-time tier, with racks N and N + 1) and an optional low-charge check, all at the design margin m (10 % for lithium). Power converts at cells × 3.2 V for ampere-hours and at the minimum operating voltage for current. No cold figure below 20 °C stamps the result provisional. Defaults are sourced from the EVE LF280 specification (version E) and the Pylontech US5000 datasheet or marked NO SOURCE, and the report marks each "default" or "entered". Scope is one standby discharge from full charge; daily cycling (BESS, RAPS) is not covered.

| Field                   | Value                                                                                                                                                                            |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**              | Accepted                                                                                                                                                                         |
| **Date**                | 2026-12-07                                                                                                                                                                       |
| **Domain**              | Calculations / Lithium sizing                                                                                                                                                    |
| **Decision-makers**     | Owner ruling 2026-12-07 (margin 10 %; method accepted after reading IEEE 2962-2025, no changes)                                                                                  |
| **Companion documents** | [ADR-016](ADR-016-capacity-rating-factor-kt.md) (j.ii), [ADR-017](ADR-017-temperature-voltage-window-procurement.md) (d), [PRD](../docs/prds/EBATT-LFP-SIZING-PRD-2026-12-07.md) |

**Amends** ADR-016 ruling (j.ii)'s pointer to "P15": this ADR is where the lithium current constraint is modelled. **Closes** the question ADR-017 (d) left open for lithium. **Does not amend** any lead-acid or NiCd ruling.

**Scope.** One discharge of a stationary LFP battery from full charge through a duty cycle. Not daily cycling (BESS, RAPS), not recharge time, not cycle life, not UPS duty sized from a maker's kW table.

**Context.** IEEE Std 485-2020 is lead-acid only (clause 1), so none of its figures applies (ADR-016 (j.ii), ADR-017 (d)). An LFP battery is limited by the energy it holds at end of life and in the cold, and by the current its BMS allows, which itself falls with state of charge and temperature (EVE LF280 specification, version E, Table 2) and is stated per module (Pylontech US5000, PY21US05-1).

**Ruling.** ebatt sizes `lithium` as the largest of the following, each carrying the design margin m:

1. _Ampere-hours:_ rated Ah = Ah removed × (1 + m) / (usable × cold × end of life).
2. _Current:_ for each step, the run of time at or above its current, joining runs separated by less than the recovery time. Rated Ah = current × (1 + m) / C, where C is the entered short-time tier whose duration covers the run, or else the continuous rating.
3. _Low charge:_ the state of charge at the end of each step, on the end-of-life and cold basis. A step above 0.2 C that ends below 30 % raises a warning. If a continuous rating below 30 % is entered, rated Ah ≥ the smaller of current × (1 + m) / that rating and Ah removed through the step / (0.70 × end of life × cold).
4. _Voltage:_ power converts to current at cells × 3.2 V for (1) and at the entered minimum operating voltage less the cable drop for (2). A minimum above 3.0 V per cell warns that the usable figure may be unreachable; no minimum entered is disclosed as "not checked".

The headline is the ceiling of the one-decimal result. Racks: N = ceil(rated Ah / rack Ah); install N + 1.

**Cold.** No cold figure below 20 °C: sized at 100 % and stamped "provisional: no cold derate applied". A cold figure entered, 100 % included: used as entered. Below the minimum discharge temperature: refused.

**Defaults** (each editable; the report marks each "default" or "entered"; the manufacturer's figures govern):

| Figure                                 | Default                 | Source                                                                                                                         |
| -------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Design margin                          | 10 %, on every check    | Owner ruling 2026-12-07. IEEE 485-2020 §6.3.3 gives 10–15 % for lead-acid only.                                                |
| End of life                            | 80 %                    | EVE LF280 specification, version E, cycle-life criterion (80 % of initial capacity). Pylontech states none.                    |
| Usable capacity                        | 95 %                    | Pylontech US5000: depth of discharge 95 %, 4,560 of 4,800 Wh. EVE recommends 10–90 % for cycling, which is outside this scope. |
| Cold capacity                          | none (provisional rule) | EVE: at least 70 % at −20 °C, 0.2 C, to 2.0 V. No sourced figure between 0 and 20 °C.                                          |
| Minimum discharge temperature          | −20 °C                  | EVE: discharge −20 to 55 °C. Pylontech: −10 °C; enter the product's own.                                                       |
| Continuous rating                      | 1 C                     | EVE Table 2 at 25 °C from 50 % charge up; Pylontech maximum 100 A on 4.8 kWh (recommended 50 A).                               |
| Short-time tiers                       | none                    | Pylontech: 2 C for 15 s and 1.2 C for 15 min; EVE Table 4: 1 C for 30 s at 25 °C. No common figure.                            |
| Recovery time                          | the tier's own duration | NO SOURCE.                                                                                                                     |
| Low-charge rating                      | none (warning only)     | EVE Table 2: 0.3 C at 20–30 %, 0.2 C at 10 %, 25 °C.                                                                           |
| Low-charge threshold and warning level | 30 %, 0.2 C             | EVE Table 2 at 25 °C.                                                                                                          |
| Rack                                   | 100 Ah                  | NO SOURCE; a typical module size, as ethospower.ai's default.                                                                  |

**Evidence base.** One cell specification and one residential module datasheet. A rack BMS may not enforce a cell's map. IEEE 2962-2025 lists system design for these batteries; the owner read it before accepting this ADR and found nothing that changes it (2026-12-07). IEEE 1679.1-2025 and IEC 62620 are not held.

**Consequences.** The generic lithium `Kt` table, the lead-acid temperature table, ageing 1.1, Peukert 1.05, efficiency 98 % and max DoD 90 % leave the lithium path and its report. Results saved before this ADR keep their numbers and their old report. The method carries a version, `LFP-1`, printed on both sites' reports, and one module and one case file serve both sites.

**Addendum, 2026-12-08 (OD-52 a): current rating and temperature.** The context above says the current a BMS allows falls with temperature, but the ruling as accepted applied temperature only to capacity. The continuous rating and every short-time tier entered for check (2) must be the manufacturer's figures at the design temperature. Below 20 °C, a result whose continuous rating is the default (EVE Table 2 at 25 °C) is stamped "provisional: current rating not derated for temperature", alongside the cold-capacity stamp where both apply. An entered rating is used as entered, as an entered cold figure is. The sized number does not change. A rating by temperature as a separate input is left to a later revision of the method.


**Amendment accepted 2026-12-09: method LFP-2.** _Drafted 2026-12-08 for plan `docs/prds/EBATT-LFP-FOLLOWUPS-PLAN-2026-12-08.md`; the owner accepted it as drafted on 2026-12-09 (OD-L1), with OD-L2 settled yes. LFP-1 above stays the method for results saved under it._ It is the "later revision" the addendum above names, and it closes the gaps the 8 December production runs and the owner's 48 V rack datasheets exposed (OD-55, N2). Every rule keeps ADR-077's structure: three checks, one margin, every figure "default" or "entered".

1. _Current rating by temperature._ An optional table of continuous ratings, one row per temperature (up to six rows). Check (2) uses the row at the highest tabulated temperature at or below the design temperature, with no interpolation; a design temperature below the coldest row is refused. A table and a single continuous rating may not both be entered. A single entered rating is used as entered, as the addendum says.
2. _Default continuous rating stamped at every temperature._ A result whose continuous rating is the default 1 C is stamped "provisional: continuous current rating not entered; 1 C assumed", whatever the temperature. The owner's seven 48 V rack datasheets of 8 December 2026 all print a 100 A BMS discharge cutoff per module, which is 0.43 C on the 230 Ah module, so the default can overstate what a real rack allows by more than half. Below 20 °C the addendum's stamp also applies. The sized number does not change.
3. _Maximum discharge temperature._ A design temperature above the maximum discharge temperature is refused. Default 55 °C, from the EVE row of the defaults table above ("discharge −20 to 55 °C"); enter the product's own.
4. _Starting charge._ An optional state of charge at the start of the duty cycle, default 100 % (this ADR's scope, "from full charge"). The ampere-hour check uses usable − (1 − start); a start at or below 1 − usable is refused. The low-charge check starts its trace at the entered state.
5. _LFP only._ A lithium input declares its cell chemistry; only LFP is sized. Any other declared chemistry is refused (OD-55 f). An input that declares none is LFP, disclosed as the default. The catalogue's chemistry constraint already admits no NMC row (`migrations/0003_battery-tables.sql`).
6. _Assistant path._ The assistant's sizing tool takes the minimum operating voltage and the cable drop and asks for them rather than defaulting them; without them the result keeps rule 4's "not checked" disclosure.

The method version becomes `LFP-2`. Results saved under LFP-1 keep their numbers and their report. Cold capacity stays provisional until the distributor supplies cold figures (OD-55 g). The case file changes on both sites in the same release.

**Addendum, 2026-12-12 (CURMAP_SIZE): sizing against a stored current map.** Where the selected
catalogue module carries a stored map of per-module current limits by temperature and state of charge
(EBATT-965), the current check additionally reads that map on the walk's own basis: the duty cycle at
end of life and in the cold, each step's starting state of charge against the highest stored row at or
below it, and the design temperature against the highest stored row at or below it (no interpolation;
below the coldest row is refused). The limit is the cell's printed per-module amperes, with its
short-time figure used only when the step's joined run fits that cell's pulse duration. A step needs
ceil(amperes x (1 + m) / limit) modules of the catalogue module's rated Ah; the rated capacity grows
to the smallest size at which every covered step fits. The map is an additional lower bound: it can
raise the size, never lower it. A map that covers only part of the duty cycle sizes the covered steps
and stamps the result "current map covers only part of the duty cycle". Lead-acid and NiCd sizing, and
a lithium calculation without a map, are unchanged.
