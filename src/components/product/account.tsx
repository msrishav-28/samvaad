"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { request, errorText } from "@/lib/client/api";
import { productRequest } from "@/lib/client/product-api";
import { useProductResource } from "@/lib/client/use-product-resource";
import { documentsListSchema } from "@/lib/product-contracts";
import { PageHeading } from "./shared";

const documentDeleteSchema = z.object({ deleted: z.boolean() });

export function Account({
  email,
  preview = false,
  emailRecoveryEnabled = true,
}: {
  email?: string;
  preview?: boolean;
  emailRecoveryEnabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const documents = useProductResource(
    preview ? null : "/api/documents",
    documentsListSchema,
  );
  const router = useRouter();
  async function deleteDocument(id: string) {
    if (preview || deletingId) return;
    setDeletingId(id);
    setMessage("");
    try {
      await productRequest(`/api/documents/${id}`, documentDeleteSchema, {
        method: "DELETE",
      });
      documents.retry();
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setDeletingId(null);
    }
  }
  return (
    <main id="main" tabIndex={-1} className="product-main account-main">
      <PageHeading eyebrow="Your account" title="Your room. Your controls.">
        Keep your account secure and understand how your practice data is used.
      </PageHeading>
      <div className="account-grid">
        <section className="account-panel">
          <span className="tag">Account access</span>
          <h2>A fresh password?</h2>
          <p>
            {email
              ? `Signed in as ${email}`
              : "Manage access to your practice account."}
          </p>
          <p>
            {emailRecoveryEnabled
              ? "We’ll send a reset link to your email. Choose a new password from that link."
              : "Change your password while signed in. Automated email recovery is not enabled."}
          </p>
          <Link
            className="button secondary"
            href={
              emailRecoveryEnabled
                ? "/auth?flow=reset"
                : "/auth?flow=update&next=%2Faccount"
            }
          >
            {emailRecoveryEnabled ? "Reset password ↗" : "Change password ↗"}
          </Link>
        </section>
        <section className="account-panel">
          <span className="tag">Your practice data</span>
          <h2>Know what stays.</h2>
          <p>
            Your transcript and feedback help you reflect on your rounds.
            Samvaad does not store or replay raw audio.
          </p>
          <Link className="text-link" href="/privacy">
            Read about your data ↗
          </Link>
          <p className="fine-print">
            See the privacy page for data-request contact information.
          </p>
        </section>
      </div>
      {!preview && (
        <section className="account-panel mb-8">
          <span className="tag">Saved PDFs</span>
          <h2>Your uploaded resumes &amp; viva materials.</h2>
          {documents.loading && !documents.data ? (
            <p className="text-sm text-graphite mt-2">Loading saved PDFs…</p>
          ) : documents.error && !documents.data ? (
            <p className="text-sm text-graphite mt-2">
              {documents.error.message}
            </p>
          ) : documents.data?.documents.length ? (
            <ul className="mt-4 flex flex-col gap-3">
              {documents.data.documents.map((doc) => (
                <li
                  key={doc.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone bg-canvas p-3"
                >
                  <div>
                    <p className="font-medium text-sm">{doc.filename}</p>
                    <p className="text-xs font-mono text-graphite">
                      {doc.kind === "resume" ? "Resume PDF" : "Viva PDF"} ·{" "}
                      {doc.status}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={deletingId === doc.id}
                    onClick={() => void deleteDocument(doc.id)}
                  >
                    {deletingId === doc.id ? "Removing…" : "Remove PDF"}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-graphite mt-2">
              No PDFs uploaded yet. Upload a resume in Interview mode or study
              notes in Viva mode.
            </p>
          )}
        </section>
      )}
      <button
        className="button"
        disabled={busy || preview}
        onClick={async () => {
          setBusy(true);
          setMessage("");
          try {
            await request("/api/auth", { action: "logout" });
            router.push("/");
            router.refresh();
          } catch (error) {
            setMessage(errorText(error));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Signing out…" : "Sign out"}
      </button>
      {message && (
        <p className="form-message" role="alert">
          {message}
        </p>
      )}
    </main>
  );
}
