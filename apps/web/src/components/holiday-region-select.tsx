/** Auswahl Feiertagsregel (Land + Region, 2.4); leer = „wie übergeordnet“. */
import { useQuery } from '@tanstack/react-query';
import { Select } from '@/components/ui/form';
import { q } from '@/lib/queries';

export function HolidayRegionSelect({
  id,
  country,
  region,
  onChange,
  inheritLabel,
}: {
  id?: string;
  country: string | null;
  region: string | null;
  onChange: (country: string | null, region: string | null) => void;
  /** Text für „keine eigene Regel“; ohne Angabe ist eine Auswahl Pflicht */
  inheritLabel?: string;
}) {
  const regions = useQuery(q.holidayRegions);
  const value = country ? `${country}|${region ?? ''}` : '';
  return (
    <Select
      id={id}
      value={value}
      onChange={(e) => {
        if (!e.target.value) return onChange(null, null);
        const [c, r] = e.target.value.split('|');
        onChange(c!, r || null);
      }}
    >
      {inheritLabel && <option value="">{inheritLabel}</option>}
      {regions.data?.countries.map((c) => (
        <optgroup key={c.code} label={c.name}>
          <option value={`${c.code}|`}>{c.name}{c.regions.length > 0 ? ' (nur bundesweit)' : ''}</option>
          {c.regions.map((r) => (
            <option key={r.code} value={`${c.code}|${r.code}`}>
              {c.name} – {r.name}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}

export function regionLabel(country: string | null, region: string | null): string {
  if (!country) return '';
  return region ? `${country}-${region}` : country;
}
