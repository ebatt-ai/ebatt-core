# ADR-078: Size batteries for daily cycling (RAPS) in one method module, CYC-1

> **Accepted 2026-12-09** (owner, OD-L3 in `docs/prds/EBATT-LFP-FOLLOWUPS-PLAN-2026-12-08.md`). The open questions at the end are answered there.

> **TL;DR** ebatt sizes a battery for daily cycling in a remote-area power system in one server module, method `CYC-1`, which the hybrid calculator calls and OD-38's check B may call; nothing enters the IEEE 485 engine. The checks follow AS/NZS 4509.2:2010 clauses 3.4.7.2 to 3.4.7.8 (energy storage, surge demand, daily depth of discharge, days of autonomy, generator-assisted systems, temperature derating), cited by clause number only. Lithium (LFP only) and lead-acid are covered; lead-acid refuses a product with no 100-hour capacity; NiCd and non-LFP lithium are refused. A figure the inputs lack is refused or disclosed, never defaulted silently.

| Field                   | Value                                                                                                                                                                                           |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**              | Accepted 2026-12-09 (owner decision OD-L3)                                                                                                                                                      |
| **Date**                | 2026-12-08                                                                                                                                                                                      |
| **Domain**              | Calculations / Cycling duty                                                                                                                                                                     |
| **Decision-makers**     | Owner, OD-55 d (2026-12-08): RAPS now, one module, lithium and lead-acid, lead-acid refuses without a 100-hour rating, its own ADR and method version, ported to ethospower.ai after it is live |
| **Companion documents** | [ADR-077](ADR-077-lfp-standby-sizing.md) (standby lithium, which excludes cycling), `docs/multi-tenancy/06-OWNER-DECISIONS.md` OD-38 and OD-55 d                                                |

**Context.** ADR-077 sizes one standby discharge from full charge and says plainly that daily cycling is outside it. The hybrid calculator sizes its battery today with a fixed 80 % depth of discharge and a 200 Ah reference unit (`src/lib/hybrid-calculator/auto-sizer/sizing-rules.ts:39`, `:166-174`, `:273-276`), neither sourced. OD-38 wants PV verification aligned with AS/NZS 4509.2, and no check B code exists yet. The owner holds AS/NZS 4509.2:2010; its battery sizing clauses are 3.4.7.1 to 3.4.7.8, charging regimes 3.4.8.5, charger sizing 3.4.10, and Appendix A is an informative worked example.

**Ruling.**

1. _Where it lives._ `src/lib/calculations/server/raps/`, server-only, one entry point. The hybrid calculator calls it; OD-38's check B may call it; the IEEE 485 engine and LFP-2 do not.
2. _Checks._ Rated capacity is the largest of: the energy-storage check over the entered days of autonomy at the maximum depth of discharge (3.4.7.3, 3.4.7.6); the daily depth-of-discharge check (3.4.7.5); the surge-demand check against the product's short-time rating (3.4.7.4); each corrected for the design temperature (3.4.7.8). A generator-assisted system takes its autonomy and depth limits from the entered generator control points (3.4.7.7). Each check is reported with the clause it follows.
3. _Lead-acid._ The capacity basis is the product's 100-hour capacity. A product without one, entered or in the catalogue, is refused: "no 100-hour capacity: cycling duty cannot be sized". The temperature correction comes from the product's data or is entered; the IEEE 485 table is not used.
4. _Lithium._ LFP only (OD-55 f). Usable fraction, end-of-life fraction and cold capacity are entered or take ADR-077's sourced defaults, marked "default"; a missing cold figure below 20 °C stamps the result provisional, as ADR-077 does. The continuous and short-time current limits follow LFP-2's current rules.
5. _Cycle life._ When a cycle-life figure is entered (cycles, rate, temperature, depth, end state of health), the module compares the daily cycles over the entered design life against it at the sized depth and warns if the design life exceeds it. When none is entered the result says "cycle life: not checked".
6. _Version and check vector._ The method carries `CYC-1`, printed wherever its result appears. Appendix A's worked example is the first test vector, its figures transcribed without its text.

**Not covered.** BESS (OD-55 d: not built). NiCd. NMC and any non-LFP lithium. Charger sizing for cycling (3.4.10) beyond reporting the clause; recharge for standby lithium is LFP_RECHARGE's.

**Open questions, answered 2026-12-09.** The owner accepted this ADR on 2026-12-09. The shepherd recorded these answers the same day, and the owner accepted all four as written on 2026-12-09, adding one requirement to the first.

- Design margin: none by default, entered only. The owner's copy shows no margin term in 3.4.7 (OCR search), and the plan's rule FX-6 allows no default without a source. The owner's addition: a result with no margin entered says so visibly, as the first working line "No design margin applied (ADR-078: none by default; enter designMargin to add one)." (EBATT-941 `working.designMarginNote`).
- Lithium usable fraction for cycling: 80 %, marked "default", from the cell maker's 10–90 % cycling recommendation ADR-077 records; an entered figure overrides it.
- Cycle life: warn, as drafted, when the design life exceeds it.
- Appendix A: its figures are not committed. The check vector is a fictional case worked by hand against the clauses, and the owner checks it once against his copy.
