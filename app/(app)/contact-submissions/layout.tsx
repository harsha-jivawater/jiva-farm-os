import { ModuleAccessLayout } from "@/components/access/module-access-layout";

export default function ContactSubmissionsLayout({ children }: { children: React.ReactNode }) {
  return (
    <ModuleAccessLayout label="Contact Submissions" module="contact-submissions">
      {children}
    </ModuleAccessLayout>
  );
}
