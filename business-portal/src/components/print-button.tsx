"use client";

import { Button } from "@/components/ui";

export function PrintButton({ label = "Print or save as PDF" }: { label?: string }) {
  return (
    <Button variant="secondary" className="h-9 print:hidden" onClick={() => window.print()}>
      {label}
    </Button>
  );
}
