// Intentionally unused by every sample app: tests the "unused components" metric.
export function Tabs({ labels }: { labels: string[] }) {
  return (
    <div role="tablist" className="failte-tabs">
      {labels.map((label) => (
        <button role="tab" key={label}>{label}</button>
      ))}
    </div>
  );
}
