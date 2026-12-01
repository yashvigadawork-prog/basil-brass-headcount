// The one memorable thing (5.1): a room with a fixed number of seats that fills as replies arrive.
import type { Need, room, Seat } from "@/lib/room";

const SEAT = { vip: "seat seat-vip", guest: "seat seat-guest", empty: "seat seat-empty" };
const NAME = { vip: "VIP", guest: "Other guest", empty: "Empty" };

// Each seat has a letter or an outline as well as a colour, because the colours alone are too alike (5.6).
const SeatMark = ({ seat }: { seat: Seat }) => (
  <span aria-hidden="true" className={SEAT[seat]}>{seat === "vip" ? "V" : seat === "guest" ? "G" : ""}</span>
);

export function RoomPanel({ state, capacity }: { state: ReturnType<typeof room>; capacity: number }) {
  const vipSeats = state.seats.filter((s) => s === "vip").length;
  return (
    <section aria-labelledby="room-heading" className="flex flex-col gap-3 rounded-xl border border-slate/30 bg-panel p-4">
      <div>
        <h2 id="room-heading" className="font-display text-2xl">The room</h2>
        <p className="text-sm text-slate">
          {state.final ? "Final seats" : "If the list closed now. Seats are given when it closes."}
        </p>
      </div>
      <p className="text-4xl font-bold tabular-nums">{state.filled} of {capacity} {capacity === 1 ? "seat" : "seats"}</p>
      <p className="font-semibold">{state.summary}</p>

      {state.seats.length > 0 ? (
        <>
          <div role="img" aria-label={`${state.summary}. ${vipSeats} filled by VIP parties.`} className="flex flex-wrap gap-1.5">
            {state.seats.map((seat, i) => <SeatMark key={i} seat={seat} />)}
          </div>
          <ul aria-label="Seat key" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {(["vip", "guest", "empty"] as const).map((seat) => (
              <li key={seat} className="flex items-center gap-1.5"><SeatMark seat={seat} />{NAME[seat]}</li>
            ))}
          </ul>
        </>
      ) : (
        <progress value={state.filled} max={capacity} aria-label="Seats filled" className="h-4 w-full accent-basil" />
      )}

      {state.waitlist.length > 0 && (
        <p className="border-t border-plum pt-3 wrap-anywhere">
          <b className="text-plum">By the door (waitlist): </b>
          {state.waitlist.map((g) => `${g.id} ${g.name}, party of ${g.extras + 1}`).join("; ")}
        </p>
      )}
    </section>
  );
}

export function SidePanel({ state, needs, children }: {
  state: ReturnType<typeof room>; needs: Need[]; children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby="food-heading" className="rounded-xl border border-slate/30 bg-panel p-4">
        <h2 id="food-heading" className="font-display text-2xl">Food needs</h2>
        {state.food.length === 0 ? <p className="mt-1">None so far</p> : (
          <ul className="mt-1 tabular-nums">
            {state.food.map((f) => <li key={f.label} className="wrap-anywhere">{f.label}: {f.people}</li>)}
          </ul>
        )}
      </section>
      <section aria-labelledby="needs-heading" className="flex flex-col gap-3 rounded-xl border border-slate/30 bg-panel p-4">
        <h2 id="needs-heading" className="font-display text-2xl">Needs you</h2>
        {needs.length === 0 ? <p>Nothing right now</p> : (
          <ul className="divide-y divide-slate/30">
            {needs.map((n) => (
              <li key={n.key} className="flex gap-2 py-2 wrap-anywhere">
                <span aria-hidden="true" className="mt-2 size-2 shrink-0 rounded-full bg-brass-text" />
                <span>{n.text}</span>
              </li>
            ))}
          </ul>
        )}
        {children}
      </section>
    </div>
  );
}
