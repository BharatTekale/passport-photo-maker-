import { expect, test } from "@playwright/test";

const TOOLS = [
  { slug: "passport", marker: /300 DPI Biometric Studio/i },
  { slug: "pdf", marker: /Edit, Merge, Split, Compress/i },
  { slug: "id-scan", marker: /CR80 PVC Card/i },
  { slug: "compress", marker: /Exact MB to KB Optimizer/i },
  { slug: "image-studio", marker: /Generate & Retouch Studio Portraits/i },
];

for (const tool of TOOLS) {
  test(`${tool.slug} tool loads without console errors`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    page.on("pageerror", (err) => errors.push(String(err)));

    await page.goto(`/?tool=${tool.slug}`);

    await expect(page.getByText(tool.marker).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#root")).not.toBeEmpty();

    const real = errors.filter(
      (e) => !/ResizeObserver|net::ERR_ABORTED|Failed to fetch|ERR_INTERNET_DISCONNECTED/i.test(e)
    );
    expect(real).toEqual([]);
  });
}

test("unknown tool falls back to the home hub", async ({ page }) => {
  await page.goto("/?tool=does-not-exist");
  await expect(page.getByText("Photo, PDF & ID Print Studio")).toBeVisible();
});
