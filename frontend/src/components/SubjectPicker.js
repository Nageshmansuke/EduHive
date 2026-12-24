import React from 'react';
import { SUBJECTS } from '../lib/subjects';

/** Pick one or more subjects. `value` is an array of names. */
export default function SubjectPicker({ value, onChange, label = 'Subjects you teach' }) {
  const toggle = (s) => onChange(value.includes(s) ? value.filter((x) => x !== s) : [...value, s]);
  return (
    <fieldset>
      <legend className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {SUBJECTS.map((s) => (
          <button
            key={s} type="button" aria-pressed={value.includes(s)} onClick={() => toggle(s)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              value.includes(s) ? 'bg-foreground text-background border-foreground' : 'bg-background border-border hover:bg-muted'
            }`}
          >
            {s}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
