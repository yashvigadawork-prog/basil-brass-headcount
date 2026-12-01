import Link from "next/link";

export function NotFoundMessage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-10">
      <p className="font-display text-2xl">Basil &amp; Brass</p>
      <h1 className="font-display text-4xl">Event not found</h1>
      <p>Check that you have the whole link, or start again with your guest list.</p>
      <Link href="/" className="btn btn-primary self-start">Go to the start page</Link>
    </main>
  );
}
