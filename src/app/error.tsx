"use client";

// W14: an unexpected fault shows a plain message and a way back, never a blank page.
import Link from "next/link";
import { Simple } from "./brand";

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <Simple title="Something went wrong">
      <p className="text-lg">The page could not be shown. Your event is safe. Try again.</p>
      <button type="button" className="btn btn-primary" onClick={() => retry()}>Try again</button>
      <Link href="/" className="link">Go to the start page</Link>
    </Simple>
  );
}
