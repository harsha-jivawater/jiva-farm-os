import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/users/types";

const pageSize = 25;
const inquiryLabels: Record<string, string> = {
  farmer: "Farmer",
  industry: "Industry or distributor",
  researcher: "Researcher"
};

export default async function ContactSubmissionsPage({
  searchParams
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const requestedPage = Number((await searchParams).page);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 && requestedPage <= 1_000_000
    ? requestedPage
    : 1;
  const start = (page - 1) * pageSize;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("supervisor_submissions")
    .select("id, created_at, inquiry_type, fields")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(start, start + pageSize);

  const submissions = data?.slice(0, pageSize) ?? [];

  return (
    <section className="space-y-6">
      <PageHeader title="Contact Submissions" description="Inquiries submitted through the Agrimain contact page." />
      {error && <p role="alert">Could not load contact submissions. Refresh to try again.</p>}
      {!error && submissions.length === 0 && <p>No contact submissions on this page.</p>}
      {submissions.map((submission) => (
        <article key={submission.id} className="rounded-lg border bg-white p-4">
          <h2 className="font-semibold">{inquiryLabels[submission.inquiry_type]}</h2>
          <time dateTime={submission.created_at} className="text-sm text-slate-600">
            {formatDateTime(submission.created_at)}
          </time>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(submission.fields).map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="break-words text-sm font-medium text-slate-600">{label}</dt>
                <dd className="whitespace-pre-wrap break-words">{value || "—"}</dd>
              </div>
            ))}
          </dl>
        </article>
      ))}
      {(page > 1 || (data?.length ?? 0) > pageSize) && (
        <nav aria-label="Contact submissions pages" className="flex gap-4">
          {page > 1 && <Link className="underline" href={`?page=${page - 1}`}>Previous</Link>}
          {(data?.length ?? 0) > pageSize && (
            <Link className="underline" href={`?page=${page + 1}`}>Next</Link>
          )}
        </nav>
      )}
    </section>
  );
}
