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
    <section aria-labelledby="room-heading" className="night flex flex-col gap-4 rounded-xl p-5 sm:p-7">
      <div>
        <h2 id="room-heading" className="title">The room</h2>
        <p className="text-sm text-mist">
          {state.final ? "Final seats" : "If the list closed now. Seats are given when it closes."}
        </p>
      </div>
      <div>
        <p className="text-5xl font-bold text-brass-light tabular-nums">
          {state.filled} of {capacity} <span className="text-2xl">{capacity === 1 ? "seat" : "seats"}</span>
        </p>
        <p className="mt-1 font-semibold">{state.summary}</p>
      </div>

      {state.seats.length > 0 ? (
        <>
          <div role="img" aria-label={`${state.summary}. ${vipSeats} filled by VIP parties.`} className="flex flex-wrap gap-2 py-1">
            {state.seats.map((seat, i) => <SeatMark key={i} seat={seat} />)}
          </div>
          <ul aria-label="Seat key" className="flex flex-wrap gap-x-5 gap-y-2 border-t border-ivory/20 pt-4 text-sm text-mist">
            {(["vip", "guest", "empty"] as const).map((seat) => (
              <li key={seat} className="flex items-center gap-2"><SeatMark seat={seat} />{NAME[seat]}</li>
            ))}
          </ul>
        </>
      ) : (
        <progress value={state.filled} max={capacity} aria-label="Seats filled" className="h-4 w-full accent-brass" />
      )}

      {state.waitlist.length > 0 && (
        <p className="border-t border-ivory/20 pt-4 wrap-anywhere">
          <b className="text-plum-light">By the door (waitlist): </b>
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
    <div className="flex flex-col gap-6">
      <section aria-labelledby="needs-heading" className="panel flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <h2 id="needs-heading" className="title">Needs you</h2>
          {needs.length > 0 && (
            <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-full bg-brass text-sm font-bold text-night">{needs.length}</span>
          )}
        </div>
        {needs.length === 0 ? <p className="text-slate">Nothing right now</p> : (
          <ul className="divide-y divide-line">
            {needs.map((n) => (
              <li key={n.key} className="flex gap-3 py-3 wrap-anywhere">
                <span aria-hidden="true" className="mt-2 size-2 shrink-0 rounded-full bg-brass-text" />
                <span>{n.text}</span>
              </li>
            ))}
          </ul>
        )}
        {children}
      </section>
      <section aria-labelledby="food-heading" className="panel">
        <h2 id="food-heading" className="title">Food needs</h2>
        {state.food.length === 0 ? <p className="mt-2 text-slate">None so far</p> : (
          <ul className="mt-2 divide-y divide-line tabular-nums">
            {state.food.map((f) => (
              <li key={f.label} className="flex justify-between gap-3 py-2 wrap-anywhere">
                <span>{f.label}<span className="sr-only">: </span></span><b>{f.people}</b>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
