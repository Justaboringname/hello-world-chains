import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";

export const metadata: Metadata = { title: "Prompt chains" };

export default async function ChainsPage() {
  await requireAdmin("/");
  return <PageHeader title="Prompt chains" description="Coming up: create, edit, reorder and run prompt chains." />;
}
