import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

export function ModelNames({ extraction, embedding, stacked, wrap, className }: {
  extraction?: string | string[];
  embedding?: string | string[];
  stacked?: boolean;
  wrap?: boolean;
  className?: string;
}) {
  const t = useTranslations("ModelNames");
  const names = (value?: string | string[]) =>
    Array.isArray(value) ? value.join(t("separator")) : value;
  const extractionNames = names(extraction);
  const embeddingNames = names(embedding);
  const labels = [
    extractionNames && t("extraction", { names: extractionNames }),
    embeddingNames && t("embedding", { names: embeddingNames }),
  ].filter(Boolean);

  if (!labels.length) return null;
  const label = labels.join(stacked ? "\n" : " · ");
  const overflow = wrap ? "[overflow-wrap:anywhere]" : "truncate";
  return (
    <div
      className={cn("min-w-0 text-[11px] leading-snug text-muted-foreground", !stacked && overflow, className)}
      title={label}
    >
      {stacked ? labels.map(line => <div key={line} className={overflow}>{line}</div>) : label}
    </div>
  );
}
