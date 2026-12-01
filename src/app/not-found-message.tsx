import Link from "next/link";
import { Simple } from "./brand";

export function NotFoundMessage() {
  return (
    <Simple title="Event not found">
      <p className="text-lg">Check that you have the whole link, or start again with your guest list.</p>
      <Link href="/" className="btn btn-primary">Go to the start page</Link>
    </Simple>
  );
}
