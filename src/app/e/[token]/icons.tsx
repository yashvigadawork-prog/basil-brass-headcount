// One small set of icons, same stroke. Status is always colour, icon and word together (5.6).
const PATHS = {
  check: "M3.5 8.5l3 3 6-7",
  cross: "M4 4l8 8M12 4l-8 8",
  clock: "M8 4.5V8l2.5 1.5M14 8a6 6 0 1 1-12 0 6 6 0 0 1 12 0z",
  queue: "M3 4h10M3 8h10M3 12h6",
};
export type IconName = keyof typeof PATHS;

export const Icon = ({ name, className = "size-4" }: { name: IconName; className?: string }) => (
  <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" className={`inline-block shrink-0 ${className}`}>
    <path d={PATHS[name]} />
  </svg>
);
