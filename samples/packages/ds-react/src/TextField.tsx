export function TextField({ label, value, onChange }: { label: string; value?: string; onChange?: (v: string) => void }) {
  return (
    <label className="failte-textfield">
      <span>{label}</span>
      <input value={value} onChange={(e) => onChange?.(e.target.value)} />
    </label>
  );
}
