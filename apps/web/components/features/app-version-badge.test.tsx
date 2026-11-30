import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PRODUCT_NAME, PRODUCT_VERSION } from "@/lib/branding";
import { AppVersionBadge } from "@/components/features/app-version-badge";

describe("AppVersionBadge", () => {
  it("shows the product version with a v prefix and an accessible label", () => {
    const html = renderToStaticMarkup(<AppVersionBadge />);

    expect(html).toContain(`>v${PRODUCT_VERSION}</span>`);
    expect(html).toContain(`aria-label="${PRODUCT_NAME} version ${PRODUCT_VERSION}"`);
  });
});
