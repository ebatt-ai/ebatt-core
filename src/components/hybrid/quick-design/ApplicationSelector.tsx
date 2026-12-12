'use client';

interface ApplicationOption {
  id: string;
  icon: string;
  name: string;
  description: string;
}

const APPLICATIONS: ApplicationOption[] = [
  { id: 'telecom', icon: '\uD83D\uDCF6', name: 'Telecom', description: 'Cell towers & BTS sites' },
  { id: 'residential', icon: '\uD83C\uDFE0', name: 'Residential', description: 'Homes & housing' },
  { id: 'commercial', icon: '\uD83C\uDFE2', name: 'Commercial', description: 'Offices & retail' },
  { id: 'industrial', icon: '\uD83C\uDFED', name: 'Industrial', description: 'Factories & workshops' },
  { id: 'mining-camp', icon: '\u26CF\uFE0F', name: 'Mining Camp', description: 'Remote mining operations' },
  { id: 'island-resort', icon: '\uD83C\uDFD6\uFE0F', name: 'Island Resort', description: 'Off-grid hospitality' },
  { id: 'rural-clinic', icon: '\uD83C\uDFE5', name: 'Rural Clinic', description: 'Healthcare facilities' },
  { id: 'edge-data-centre', icon: '\uD83D\uDDA5\uFE0F', name: 'Edge Data Centre', description: 'Compute & networking' },
  { id: 'agricultural', icon: '\uD83C\uDF3E', name: 'Agricultural', description: 'Farms & irrigation' },
  { id: 'rural-community', icon: '\uD83C\uDFD8\uFE0F', name: 'Rural Community', description: 'Village microgrids' },
];

interface ApplicationSelectorProps {
  onSelect: (applicationId: string) => void;
  selected: string | null;
}

export function ApplicationSelector({ onSelect, selected }: ApplicationSelectorProps): React.ReactElement {
  return (
    <div>
      <h2 className="text-xl font-semibold text-slate-200 mb-2">What is your application?</h2>
      <p className="text-slate-400 mb-6 text-sm">Select the type of site you want to power.</p>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {APPLICATIONS.map((app) => (
          <button
            key={app.id}
            type="button"
            onClick={() => onSelect(app.id)}
            className={`flex flex-col items-center p-4 rounded-xl border transition-all min-h-[88px] ${
              selected === app.id
                ? 'border-blue-500 bg-blue-500/10 ring-1 ring-blue-500'
                : 'border-slate-700 bg-slate-800/50 hover:border-slate-600 hover:bg-slate-800'
            }`}
          >
            <span className="text-2xl mb-2" role="img" aria-label={app.name}>
              {app.icon}
            </span>
            <span className="text-sm font-medium text-slate-200">{app.name}</span>
            <span className="text-xs text-slate-400 mt-0.5 text-center">{app.description}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
