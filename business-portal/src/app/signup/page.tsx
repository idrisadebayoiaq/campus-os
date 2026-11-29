import Link from "next/link";
import { AuthFrame } from "@/components/auth-frame";
import { SignupTypePicker } from "@/components/auth-forms";
import { BUSINESS_TYPES } from "@/lib/business-types";

export const metadata = { title: "Create your account" };

const OPTIONS = [
  ...BUSINESS_TYPES.map((t) => ({
    href: `/signup/business?type=${t.key}`,
    label:
      t.key === "housing_provider"
        ? "Housing agent / landlord"
        : t.key === "food_vendor"
          ? "Restaurant / food vendor"
          : t.title,
    hint: t.description,
  })),
  {
    href: "/signup/lecturer",
    label: "Lecturer",
    hint: "Run classes and announcements.",
  },
  {
    href: "/signup/school",
    label: "School authority",
    hint: "Verify students, departments and lecturers.",
  },
  {
    href: "/signup/staff",
    label: "Staff / Admin / Support",
    hint: "For invited CampusOS support or admin accounts.",
  },
];

export default function SignupPage() {
  return (
    <AuthFrame
      eyebrow="Get started"
      title="Create your account"
      description="Select your role to continue."
      panelTitle="The right tools, nothing extra"
      panelBody="Each account gets only the tools it needs."
      footer={
        <p>
          Already registered?{" "}
          <Link href="/login" className="font-medium text-fg underline underline-offset-2">
            Log in
          </Link>
        </p>
      }
    >
      <div className="space-y-4">
        <SignupTypePicker options={OPTIONS} />
        <p className="rounded-2xl bg-surface px-4 py-3 text-xs leading-5 text-muted">
          <span className="font-semibold text-fg">Student?</span> Use the CampusOS mobile app.{" "}
          <a
            href={`${process.env.NEXT_PUBLIC_STUDENT_WEB_URL || "https://campusos-stud.vercel.app"}/download`}
            className="font-medium text-fg underline underline-offset-2"
          >
            Get the app
          </a>
        </p>
      </div>
    </AuthFrame>
  );
}
