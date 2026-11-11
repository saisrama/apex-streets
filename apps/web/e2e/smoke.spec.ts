import { expect, test } from "@playwright/test";

test("builder loads with map, panels and OSM attribution", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /apex streets/i })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Analysis" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Score" })).toBeVisible();
  await expect(page.getByText(/OpenStreetMap contributors/).first()).toBeVisible();
  await expect(page.getByText(/plausibility estimate, not an engineering or regulatory assessment/i)).toBeVisible();
});
