import { Suspense } from "react";
import { EventView, Loading } from "./event";

export default function EventPage({ params }: PageProps<"/e/[token]">) {
  return (
    <Suspense fallback={<Loading />}>
      {params.then(({ token }) => <EventView key={token} token={token} />)}
    </Suspense>
  );
}
