// Copied from Marketerp/files/app/roll-label.tsx by scripts/sync-kit.mjs. Do not edit; change the source and re-run npm run kit:sync.
export default function RollLabel({ label }: { label: string }) {
  return (
    <span aria-hidden="true" className="roll text">
      {Array.from(label, (letter, i) => (
        <span key={i} style={{transitionDelay: i * 9 + "ms"}} data-letter={letter}>{letter}</span>
      ))}
    </span>
  );
}
