"use client";
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto max-w-xl p-10 text-center text-amber-50">
      <h1 className="text-2xl font-bold">Something went wrong</h1>
      <p className="mt-2 text-sm text-slate-300">{error.message || "Unexpected error."} Your data is not lost: the investigation can be re-run.</p>
      <button onClick={reset} className="mt-4 rounded-md bg-amber-500 px-4 py-2 font-semibold text-black">Try again</button>
    </main>
  );
}
