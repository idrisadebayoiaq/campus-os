import Link from "next/link";
import { AuthFrame } from "@/components/auth-frame";
import { SignupForm } from "@/components/auth-forms";
import { SignupSteps } from "@/components/signup-steps";

export const metadata = { title: "Sign up as lecturer" };

export default function LecturerSignupPage() {
  return (
    <AuthFrame
      eyebrow="Lecturer"
      title="Create your lecturer account"
      description="Log in with your personal email. After signup, apply with your personal and school email so your school authority can verify you."
      panelTitle="School must already be on CampusOS"
      panelBody="CampusOS registers schools. If yours is not listed, email support with your school email and personal email. Your school authority reviews your application before class tools unlock."
    >
      <div className="mb-6">
        <SignupSteps kind="lecturer" />
      </div>
      <SignupForm intent="lecturer" redirectTo="/apply/lecturer" />
      <div className="mt-6 space-y-3 border-t border-border pt-5 text-sm text-muted">
        <p>
          Not a lecturer?{" "}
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
