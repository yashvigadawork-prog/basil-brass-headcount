"use client";

// W14: an unexpected fault shows a plain message and a way back, never a blank page.
import Link from "next/link";

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-start gap-4 px-4 py-10">
      <h1 className="font-display text-4xl">Something went wrong</h1>
      <p>The page could not be shown. Your event is safe. Try again.</p>
      <button type="button" className="btn btn-primary" onClick={() => retry()}>Try again</button>
      <Link href="/" className="inline-flex min-h-11 items-center underline">Go to the start page</Link>
    </main>
  );
}
