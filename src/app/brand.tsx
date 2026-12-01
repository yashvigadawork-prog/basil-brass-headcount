import Link from "next/link";

// A table seen from above: eight places around it.
const PLACES = Array.from({ length: 8 }, (_, i) => {
  const angle = (i * Math.PI) / 4;
  return [16 + 11 * Math.cos(angle), 16 + 11 * Math.sin(angle)];
});

export const Brand = () => (
  <Link href="/" className="inline-flex min-h-11 items-center gap-3 font-display text-2xl">
    <svg aria-hidden="true" viewBox="0 0 32 32" className="size-9 shrink-0 text-brass">
      <circle cx="16" cy="16" r="5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      {PLACES.map(([x, y], i) => <circle key={i} cx={x.toFixed(2)} cy={y.toFixed(2)} r="2.4" fill="currentColor" />)}
    </svg>
    Basil &amp; Brass
  </Link>
);

/** A page with the dark header and one simple message under it. */
export const Simple = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <main className="flex w-full flex-1 flex-col">
    <header className="night masthead">
      <div className="wrap flex flex-col gap-6 py-6 pb-10">
        <div><Brand /></div>
        <h1 className="font-display text-4xl sm:text-5xl">{title}</h1>
      </div>
    </header>
    <div className="wrap flex flex-col items-start gap-4 py-8">{children}</div>
  </main>
);
