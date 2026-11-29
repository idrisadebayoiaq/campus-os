import { ButtonLink, Container, EmptyState } from "@/components/ui";
import type { TeamRole } from "@/lib/business";

/** Friendly "not for your role" page, so team members never hit a blank page or a redirect loop. */
export function TeamOnly({
  need,
  what,
  links = [],
}: {
  need: Exclude<TeamRole, "staff">;
  /** e.g. "Tenants", "Payouts" */
  what: string;
  /** Pages this person can use instead. */
  links?: { href: string; label: string }[];
}) {
  const description =
    need === "owner"
      ? `${what} is for the business owner only. Ask the owner if something here needs changing.`
      : `${what} is for the owner and managers. As staff you handle orders, messages and viewings; ask a manager or the owner for changes here.`;
  return (
    <Container>
      <div className="space-y-4 py-8 sm:py-12">
        <EmptyState title={need === "owner" ? "Owner only" : "Owners and managers only"} description={description} />
        <div className="flex flex-wrap justify-center gap-2">
          {links.map((l) => (
            <ButtonLink key={l.href} href={l.href} variant="secondary">
              {l.label}
            </ButtonLink>
          ))}
          <ButtonLink href="/dashboard" variant="ghost">
            Back to overview
          </ButtonLink>
        </div>
      </div>
    </Container>
  );
}
