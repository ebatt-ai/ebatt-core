"use client";
/**
 * DISTSWEDIT (EBATT-633 S6): the bus-tie, changeovers and feeders (unmounted until DISTSWUI). A changeover's
 * Remove is blocked while a feeder is fed from it, and the reason names those feeders.
 */
import { DISTRIBUTION_LIMITS, type DistributionTopology } from "@/lib/distribution/topology-schema";
import {
  SLOT_KINDS, addBusTie, addChangeover, addFeeder, referencesTo, removeChangeover, removeFeeder, removeLink, updateIn,
  updateLink,
} from "@/lib/distribution/topology-edit";
import { AddButton, ElementRow, TagSelect, type TopologyEditorProps } from "./TopologyBusesEditor";
import { TopologyDeviceFields } from "./TopologyDeviceFields";

// Class strings copied from EquipmentFormSection.tsx:29–31 (LABEL, FIELD, STATUS); that file is not imported here.
const LABEL = "block text-xs text-slate-400 mb-1";
const FIELD = "w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-1.5 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none";
const STATUS = "text-xs text-slate-400";
type Feeder = DistributionTopology["feeders"][number];
type BusTieDevice = NonNullable<DistributionTopology["busTie"]>["device"];
type ChangeoverDevice = DistributionTopology["changeovers"][number]["device"];

/** Two bus selects (`${testId}-bus-0`, `-bus-1`): each shows its `<path>.<k>` issue, and the pair-level `<path>`
 *  issue (two distinct buses) is shown after them. */
function PairSelects({ testId, label, value, options, path, issues, onChange }: { testId: string; label: string;
  value: [string, string]; options: readonly string[]; path: string; issues: TopologyEditorProps["issues"];
  onChange: (pair: [string, string]) => void }): React.ReactElement {
  return (
    <>
      {([0, 1] as const).map((k) => <TagSelect key={k} testId={`${testId}-bus-${k}`} label={`${label} ${k + 1}`} value={value[k]}
        options={options} issue={issues[`${path}.${k}`]?.join("; ")}
        onChange={(tag) => onChange(k === 0 ? [tag, value[1]] : [value[0], tag])} />)}
      {issues[path] && <span className={STATUS}>{issues[path].join("; ")}</span>}
    </>
  );
}

/** The S5 bus wording, so a changeover's guard reads like a bus's. */
const inUse = (refs: string[]): string | null => (refs.length > 0 ? `In use by ${refs.join(", ")}: move or remove those first` : null);

/** The bus-tie, changeovers (two source buses each) and feeders (from a bus or a changeover, a load and an optional
 *  device). Rows are keyed by tag so slot state follows its element. */
export function TopologyLinksEditor({ topology: t, issues, catalogue, onChange }: TopologyEditorProps): React.ReactElement {
  const busIds = t.buses.map((b) => b.id);
  const sources = [...busIds, ...t.changeovers.map((c) => c.id)];
  const slot = { issues, catalogue } as const;
  const twoBusHint = (what: string): React.ReactNode => t.buses.length < 2 && <span className={STATUS}>A {what} needs two buses</span>;
  return (
    <div>
      <section>
        <h3>Bus-tie</h3>
        {t.busTie ? (
          <ElementRow key={t.busTie.id} testId="dist-edit-bustie" tag={t.busTie.id} blocked={null} onRemove={() => onChange(removeLink(t, "busTie"))}>
            <PairSelects testId="dist-edit-bustie" label="Bus" value={t.busTie.buses} options={busIds} path="busTie.buses"
              issues={issues} onChange={(buses) => onChange(updateLink(t, "busTie", { buses }))} />
            {/* Required slot: no Remove is rendered, and the guard keeps the key from ever being deleted. */}
            <TopologyDeviceFields {...slot} optional={false} testId={`dist-device-${t.busTie.id}-device`} label="Bus-tie switch"
              kinds={SLOT_KINDS.busTie} device={t.busTie.device} path="busTie.device"
              onChange={(d) => { if (d) onChange(updateLink(t, "busTie", { device: d as BusTieDevice })); }} />
          </ElementRow>
        ) : <><AddButton id="bustie" text="Add bus-tie" op={addBusTie} t={t} onChange={onChange} />{twoBusHint("bus-tie")}</>}
      </section>
      <section>
        <h3>Changeovers</h3>
        {t.changeovers.map((c, i) => (
          <ElementRow key={c.id} testId={`dist-edit-changeover-${c.id}`} tag={c.id} blocked={inUse(referencesTo(t, c.id))}
            onRemove={() => onChange(removeChangeover(t, c.id))}>
            <PairSelects testId={`dist-edit-changeover-${c.id}`} label="Source bus" value={c.sources} options={busIds}
              path={`changeovers.${i}.sources`} issues={issues} onChange={(s) => onChange(updateIn(t, "changeovers", c.id, { sources: s }))} />
            <TopologyDeviceFields {...slot} optional={false} testId={`dist-device-${c.id}-device`} label="Changeover switch"
              kinds={SLOT_KINDS.changeover} device={c.device} path={`changeovers.${i}.device`}
              onChange={(d) => { if (d) onChange(updateIn(t, "changeovers", c.id, { device: d as ChangeoverDevice })); }} />
          </ElementRow>
        ))}
        <AddButton id="changeover" text="Add changeover" op={addChangeover} t={t} onChange={onChange} />
        <span className={STATUS}>Up to {DISTRIBUTION_LIMITS.changeovers} changeovers</span>
        {twoBusHint("changeover")}
      </section>
      <section>
        <h3>Feeders</h3>
        {t.feeders.map((f, i) => (
          <ElementRow key={f.id} testId={`dist-edit-feeder-${f.id}`} tag={f.id} blocked={null} onRemove={() => onChange(removeFeeder(t, f.id))}>
            <TagSelect testId={`dist-edit-feeder-${f.id}-from`} label="From" value={f.from} options={sources}
              issue={issues[`feeders.${i}.from`]?.join("; ")} onChange={(from) => onChange(updateIn(t, "feeders", f.id, { from }))} />
            {/* Passed through raw: "" stays "" (a required key); trimming and the formula-lead rule are the schema's. */}
            <label className={LABEL}>Load
              <input data-testid={`dist-edit-feeder-${f.id}-load`} className={FIELD} value={f.load}
                onChange={(e) => onChange(updateIn(t, "feeders", f.id, { load: e.target.value }))} />
              {issues[`feeders.${i}.load`] && <span className={STATUS}>{issues[`feeders.${i}.load`].join("; ")}</span>}
            </label>
            <TopologyDeviceFields {...slot} optional testId={`dist-device-${f.id}-device`} label="Feeder device" kinds={SLOT_KINDS.feeder}
              device={f.device} path={`feeders.${i}.device`}
              onChange={(d) => onChange(updateIn(t, "feeders", f.id, { device: d as Feeder["device"] }))} />
          </ElementRow>
        ))}
        <AddButton id="feeder" text="Add feeder" op={addFeeder} t={t} onChange={onChange} />
        <span className={STATUS}>Up to {DISTRIBUTION_LIMITS.feeders} feeders</span>
      </section>
    </div>
  );
}
