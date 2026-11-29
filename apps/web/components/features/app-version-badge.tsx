import { PRODUCT_NAME, PRODUCT_VERSION } from "@/lib/branding";

export function AppVersionBadge() {
  return (
    <span
      aria-label={`${PRODUCT_NAME} version ${PRODUCT_VERSION}`}
      className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground"
    >
      v{PRODUCT_VERSION}
    </span>
  );
}
