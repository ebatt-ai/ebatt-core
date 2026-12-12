"use client";
/**
 * DISTSWEDIT (EBATT-633 S5): buses, strings and the LVD (unmounted until DISTSWUI). A blocked Remove names what blocks
 * it. ElementRow and TagSelect are shared with S6's links editor.
 */
import { DISTRIBUTION_LIMITS, type DistributionTopology } from "@/lib/distribution/topology-schema";
import {
  SLOT_KINDS, addBus, addLvd, addString, referencesTo, removeBus, removeLink, removeString, updateIn, updateLink,
} from "@/lib/distribution/topology-edit";
import { TopologyDeviceFields } from "./TopologyDeviceFields";
import type { DistributionCatalogue } from "./use-distribution-catalogue";

// Class strings copied from EquipmentFormSection.tsx:29–31 (LABEL, FIELD, STATUS); that file is not imported here.
const LABEL = "block text-xs text-slate-400 mb-1";
const FIELD = "w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-1.5 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none";
const STATUS = "text-xs text-slate-400";
type TopologyString = DistributionTopology["strings"][number];
type LvdDevice = NonNullable<DistributionTopology["lvd"]>["device"];
type Topology = DistributionTopology;

export interface TopologyEditorProps {
  topology: DistributionTopology;
  issues: Readonly<Record<string, string[]>>;
  catalogue: DistributionCatalogue;
  onChange: (topology: DistributionTopology) => void;
}

/** One element: its tag, a Remove button (`${testId}-remove`, disabled with `blocked` shown when set), and its fields. */
export function ElementRow({ testId, tag, blocked, onRemove, children }: { testId: string; tag: string;
  blocked: string | null; onRemove: () => void; children?: React.ReactNode }): React.ReactElement {
  return (
    <div data-testid={testId}>
      <span>{tag}</span>
      <button type="button" data-testid={`${testId}-remove`} disabled={blocked !== null} onClick={onRemove}>Remove {tag}</button>
      {blocked !== null && <span className={STATUS}>{blocked}</span>}
      {children}
    </div>
  );
}

/** A <label>+<select> of tags; `issue` (joined messages) is shown under it. A stale stored tag stays shown as stored. */
export function TagSelect({ testId, label, value, options, issue, onChange }: { testId: string; label: string;
  value: string; options: readonly string[]; issue?: string; onChange: (tag: string) => void }): React.ReactElement {
  const shown = options.includes(value) ? options : [value, ...options];
  return (
    <label className={LABEL}>{label}
      <select data-testid={testId} className={FIELD} value={value} onChange={(e) => onChange(e.target.value)}>
        {shown.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
      {issue && <span className={STATUS}>{issue}</span>}
    </label>
  );
}

/** Disabled exactly when its operation returns the same object (§4.7); shared with TopologyLinksEditor. */
export function AddButton({ id, text, op, t, onChange }: { id: string; text: string; op: (t: Topology) => Topology; t: Topology;
  onChange: (t: Topology) => void }): React.ReactElement {
  return <button type="button" data-testid={`dist-edit-add-${id}`} disabled={op(t) === t} onClick={() => onChange(op(t))}>{text}</button>;
}

/** Buses, battery strings (bus, isolator, protection) and the LVD. Rows are keyed by tag so slot state follows its element. */
export function TopologyBusesEditor({ topology: t, issues, catalogue, onChange }: TopologyEditorProps): React.ReactElement {
  const busIds = t.buses.map((b) => b.id);
  const busBlocked = (id: string): string | null => {
    const refs = referencesTo(t, id);
    if (refs.length > 0) return `In use by ${refs.join(", ")}: move or remove those first`;
    return t.buses.length === 1 ? "A topology needs at least one bus" : null;
  };
  const slot = { optional: true, issues, catalogue } as const;
  return (
    <div>
      <section>
        <h3>Buses</h3>
        {t.buses.map((b) => <ElementRow key={b.id} testId={`dist-edit-bus-${b.id}`} tag={b.id} blocked={busBlocked(b.id)}
          onRemove={() => onChange(removeBus(t, b.id))} />)}
        <AddButton id="bus" text="Add bus" op={addBus} t={t} onChange={onChange} />
        <span className={STATUS}>Up to {DISTRIBUTION_LIMITS.buses} buses</span>
      </section>
      <section>
        <h3>Battery strings</h3>
        {t.strings.map((s, i) => (
          <ElementRow key={s.id} testId={`dist-edit-string-${s.id}`} tag={s.id} onRemove={() => onChange(removeString(t, s.id))}
            blocked={t.strings.length === 1 ? "A topology needs at least one battery string" : null}>
            <TagSelect testId={`dist-edit-string-${s.id}-bus`} label="On bus" value={s.bus} options={busIds}
              issue={issues[`strings.${i}.bus`]?.join("; ")} onChange={(bus) => onChange(updateIn(t, "strings", s.id, { bus }))} />
            <TopologyDeviceFields {...slot} testId={`dist-device-${s.id}-isolator`} label="Isolator" kinds={SLOT_KINDS.isolator}
              device={s.isolator} path={`strings.${i}.isolator`}
              onChange={(d) => onChange(updateIn(t, "strings", s.id, { isolator: d as TopologyString["isolator"] }))} />
            <TopologyDeviceFields {...slot} testId={`dist-device-${s.id}-protection`} label="Fuse or breaker"
              kinds={SLOT_KINDS.protection} device={s.protection} path={`strings.${i}.protection`}
              onChange={(d) => onChange(updateIn(t, "strings", s.id, { protection: d as TopologyString["protection"] }))} />
          </ElementRow>
        ))}
        <AddButton id="string" text="Add string" op={addString} t={t} onChange={onChange} />
      </section>
      <section>
        <h3>Low-voltage disconnect (LVD)</h3>
        {t.lvd ? (
          <ElementRow key={t.lvd.id} testId="dist-edit-lvd" tag={t.lvd.id} blocked={null} onRemove={() => onChange(removeLink(t, "lvd"))}>
            <TagSelect testId="dist-edit-lvd-bus" label="On bus" value={t.lvd.bus} options={busIds}
              issue={issues["lvd.bus"]?.join("; ")} onChange={(bus) => onChange(updateLink(t, "lvd", { bus }))} />
            {/* Required slot: no Remove is rendered, and the guard keeps the key from ever being deleted. */}
            <TopologyDeviceFields {...slot} optional={false} testId={`dist-device-${t.lvd.id}-device`} label="LVD device"
              kinds={SLOT_KINDS.lvd} device={t.lvd.device} path="lvd.device"
              onChange={(d) => { if (d) onChange(updateLink(t, "lvd", { device: d as LvdDevice })); }} />
          </ElementRow>
        ) : <AddButton id="lvd" text="Add LVD" op={addLvd} t={t} onChange={onChange} />}
      </section>
    </div>
  );
}
