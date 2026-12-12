"use client";

import { useState, useCallback, useEffect } from "react";

interface ManufacturerOption {
  id: number;
  name: string;
  country: string | null;
}

interface CreateManufacturerFormProps {
  onCreated: () => void;
  onCancel: () => void;
  onError: (msg: string) => void;
}

const REGIONS = [
  { value: "north_america", label: "North America" },
  { value: "europe", label: "Europe" },
  { value: "asia_pacific", label: "Asia Pacific" },
  { value: "middle_east", label: "Middle East" },
  { value: "latin_america", label: "Latin America" },
  { value: "africa", label: "Africa" },
];

const CHEMISTRIES = [
  { value: "VRLA", label: "VRLA" },
  { value: "LiFePO4", label: "LiFePO4" },
  { value: "NiCd", label: "NiCd" },
  { value: "VLA", label: "VLA" },
];

export default function CreateManufacturerForm({
  onCreated,
  onCancel,
  onError,
}: CreateManufacturerFormProps): React.ReactElement {
  const [dropdownOptions, setDropdownOptions] = useState<ManufacturerOption[]>([]);
  const [creating, setCreating] = useState(false);
  const [manufacturerId, setManufacturerId] = useState<number | "">("");
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [regions, setRegions] = useState<string[]>([]);
  const [chemistries, setChemistries] = useState<string[]>([]);
  const [notes, setNotes] = useState("");

  const fetchDropdown = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/admin/manufacturers?dropdown=true", {
        credentials: "include",
        cache: "no-store",
      });
      if (res.ok) {
        const data = await res.json();
        setDropdownOptions(data.result.manufacturers);
      }
    } catch {
      // Non-critical
    }
  }, []);

  useEffect(() => {
    fetchDropdown();
  }, [fetchDropdown]);

  const toggleCheckbox = (value: string, list: string[], setter: (v: string[]) => void): void => {
    setter(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  };

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!manufacturerId || !email) return;
    setCreating(true);
    try {
      const res = await fetch("/api/v1/admin/manufacturers", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          manufacturerId,
          email,
          firstName: firstName || null,
          lastName: lastName || null,
          regionsServed: regions,
          chemistriesOffered: chemistries,
          notes: notes || null,
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        onError(errData?.error?.message ?? `Error ${res.status}`);
        return;
      }
      onCreated();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to create");
    } finally {
      setCreating(false);
    }
  };

  const inputClass = "w-full bg-slate-900 border border-slate-600 rounded px-3 py-2 text-slate-100 text-sm";

  return (
    <div className="bg-slate-800 border border-slate-600 rounded-lg p-4 mb-4">
      <h3 className="text-md font-semibold mb-3">Create Manufacturer Profile</h3>
      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label className="block text-sm text-slate-400 mb-1">Manufacturer</label>
          <select
            value={manufacturerId}
            onChange={(e) => setManufacturerId(e.target.value ? Number(e.target.value) : "")}
            required
            className={inputClass}
          >
            <option value="">Select manufacturer...</option>
            {dropdownOptions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}{m.country ? ` (${m.country})` : ""}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-sm text-slate-400 mb-1">Email *</label>
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label className="block text-sm text-slate-400 mb-1">First Name</label>
            <input type="text" value={firstName} onChange={(e) => setFirstName(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label className="block text-sm text-slate-400 mb-1">Last Name</label>
            <input type="text" value={lastName} onChange={(e) => setLastName(e.target.value)} className={inputClass} />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-sm text-slate-400 mb-1">Regions Served</label>
            <div className="flex flex-wrap gap-2">
              {REGIONS.map((r) => (
                <label key={r.value} className="flex items-center gap-1 text-xs text-slate-300">
                  <input
                    type="checkbox" checked={regions.includes(r.value)}
                    onChange={() => toggleCheckbox(r.value, regions, setRegions)}
                    className="rounded border-slate-600"
                  />
                  {r.label}
                </label>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-sm text-slate-400 mb-1">Chemistries Offered</label>
            <div className="flex flex-wrap gap-2">
              {CHEMISTRIES.map((c) => (
                <label key={c.value} className="flex items-center gap-1 text-xs text-slate-300">
                  <input
                    type="checkbox" checked={chemistries.includes(c.value)}
                    onChange={() => toggleCheckbox(c.value, chemistries, setChemistries)}
                    className="rounded border-slate-600"
                  />
                  {c.label}
                </label>
              ))}
            </div>
          </div>
        </div>
        <div>
          <label className="block text-sm text-slate-400 mb-1">Notes</label>
          <textarea
            value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className={inputClass}
          />
        </div>
        <div className="flex gap-2">
          <button
            type="submit" disabled={creating}
            className="px-4 py-2 bg-cyan-700 hover:bg-cyan-600 disabled:bg-slate-700 text-white rounded text-sm min-h-[44px]"
          >
            {creating ? "Creating..." : "Create"}
          </button>
          <button
            type="button" onClick={onCancel}
            className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-slate-300 rounded text-sm min-h-[44px]"
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
