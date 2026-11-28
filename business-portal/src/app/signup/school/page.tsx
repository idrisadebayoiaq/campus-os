import Link from "next/link";
import { AuthFrame } from "@/components/auth-frame";
import { SignupForm } from "@/components/auth-forms";
import { SignupSteps } from "@/components/signup-steps";

export const metadata = { title: "Sign up as school authority" };

export default function SchoolSignupPage() {
  return (
    <AuthFrame
      eyebrow="School authority"
      title="Create your school account"
      description="Create your login, then request access for your school. CampusOS confirms it with your official school email before your tools unlock."
      panelTitle="Manage your school on CampusOS"
      panelBody="Verify students, manage departments, approve lecturers and send school announcements — only the tools a school needs."
    >
      <div className="mb-6">
        <SignupSteps kind="school" />
      </div>
      <SignupForm intent="school" redirectTo="/apply/school" />
      <div className="mt-6 space-y-3 border-t border-border pt-5 text-sm text-muted">
        <p>
          Not a school authority?{" "}
          <Link href="/signup" className="font-medium text-fg underline underline-offset-2">
            Choose another account type
          </Link>
        </p>
        <p>
          Already registered?{" "}
          <Link href="/login" className="font-medium text-fg underline underline-offset-2">
            Log in
          </Link>
        </p>
      </div>
    </AuthFrame>
  );
}
