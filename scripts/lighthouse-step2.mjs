/**
 * Lighthouse audit for the Passport "Background & Outfit" step.
 *
 * Step 2 is client state (no URL), so a normal navigation audit cannot see it.
 * This script drives the real production build with Puppeteer, then uses the
 * Lighthouse user-flow API to snapshot the step (accessibility, best-practices,
 * SEO) and a timespan around an interaction (TBT/CLS/INP). It also measures the
 * click-to-AI-Studio latency so a broken lazy chunk shows up as a regression.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import puppeteer from "puppeteer-core";
import { startFlow } from "lighthouse";

const PORT = 4174;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT_DIR = "lighthouse-reports";
const HINT = "Need formal attire? Use the AI suit preset";
const PRESET = "Formal Blazer & Tie";
const MAX_CLICK_TO_STUDIO_MS = Number(process.env.MAX_CLICK_TO_STUDIO_MS) || 8000;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForServer(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // server not up yet
    }
    await wait(400);
  }
  throw new Error("audit server did not start");
}

async function clickByText(page, pattern) {
  const clicked = await page.evaluate((source) => {
    const re = new RegExp(source, "i");
    const button = [...document.querySelectorAll("button")].find((b) =>
      re.test((b.textContent || "").trim())
    );
    if (!button) return false;
    button.click();
    return true;
  }, pattern.source);
  if (!clicked) throw new Error(`button not found: ${pattern}`);
}

async function main() {
  const server = spawn(process.execPath, ["dist/server.cjs"], {
    env: { ...process.env, PORT: String(PORT), NODE_ENV: "production" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (d) => process.stdout.write(`[audit-server] ${d}`));
  server.stderr.on("data", (d) => process.stderr.write(`[audit-server] ${d}`));

  let browser;
  const failures = [];
  try {
    await waitForServer();

    const launchOptions = {
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
    };
    const executablePath = process.env.CHROME_PATH || process.env.PUPPETEER_EXECUTABLE_PATH;
    if (executablePath) launchOptions.executablePath = executablePath;
    else launchOptions.channel = "chrome";

    browser = await puppeteer.launch(launchOptions);
    const page = await browser.newPage();
    await page.setViewport({ width: 1350, height: 940 });

    await page.goto(`${BASE}/?tool=passport`, { waitUntil: "networkidle2", timeout: 60_000 });
    const fileInput = await page.waitForSelector('input[type="file"]', { timeout: 20_000 });
    await fileInput.uploadFile(path.resolve("public/pwa-192x192.png"));
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll("button")].some((b) =>
          /Advanced Edit/i.test(b.textContent || "")
        ),
      { timeout: 30_000 }
    );
    await clickByText(page, /Advanced Edit/i);
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll("button")].some((b) =>
          /^BG Touch-up$/i.test((b.textContent || "").trim())
        ),
      { timeout: 30_000 }
    );
    await clickByText(page, /^BG Touch-up$/i);
    await page.waitForFunction((hint) => document.body.innerText.includes(hint), { timeout: 30_000 }, HINT);
    console.log("step 2 reached");

    const flow = await startFlow(page, { name: "passport-step2" });
    await flow.snapshot({ name: "step2" });

    await flow.startTimespan({ name: "step2-interaction" });
    // Toggle the background-colour palette open/closed: a real in-step interaction
    // that never leaves step 2, so INP/TBT/CLS are measured on the step itself.
    const togglePalette = async () => {
      const ok = await page.evaluate(() => {
        const btn = document.querySelector('button[title*="More background colors"]');
        if (!btn) return false;
        btn.click();
        return true;
      });
      if (!ok) throw new Error("background colour palette toggle not found");
    };
    await togglePalette();
    await wait(250);
    await togglePalette();
    await wait(150);
    await flow.endTimespan();

    const result = await flow.createFlowResult();
    const reportHtml = await flow.generateReport();
    const stepLhr = result?.steps?.find((s) => s.name === "step2")?.lhr ?? result?.lhr;

    const scores = {};
    for (const [id, category] of Object.entries(stepLhr?.categories ?? {})) {
      if (typeof category?.score === "number") scores[id] = category.score;
    }

    const timespanLhr = result?.steps?.find((s) => s.name === "step2-interaction")?.lhr;
    const metrics = {
      totalBlockingTimeMs: timespanLhr?.audits?.["total-blocking-time"]?.numericValue,
      cumulativeLayoutShift: timespanLhr?.audits?.["cumulative-layout-shift"]?.numericValue,
      interactionToNextPaintMs: timespanLhr?.audits?.["interaction-to-next-paint"]?.numericValue,
    };

    // Clicking the hint lazy-loads the AI studio; measure the real handoff cost.
    const clickStarted = Date.now();
    await clickByText(page, /Need formal attire/i);
    await page.waitForFunction((preset) => document.body.innerText.includes(preset), { timeout: 30_000 }, PRESET);
    const clickToStudioMs = Date.now() - clickStarted;

    fs.mkdirSync(OUT_DIR, { recursive: true });
    if (typeof reportHtml === "string") {
      fs.writeFileSync(path.join(OUT_DIR, "passport-step2.html"), reportHtml);
    }
    fs.writeFileSync(
      path.join(OUT_DIR, "passport-step2-summary.json"),
      JSON.stringify({ scores, metrics, clickToStudioMs, steps: result?.steps?.map((s) => s.name) }, null, 2)
    );
    fs.writeFileSync(
      path.join(OUT_DIR, "passport-step2-lhr.json"),
      JSON.stringify(stepLhr, null, 2)
    );

    console.log("step 2 category scores:", scores);
    console.log("step 2 interaction metrics:", metrics);
    console.log(`click -> AI studio: ${clickToStudioMs} ms`);

    if (typeof scores.accessibility === "number" && scores.accessibility < 1) {
      failures.push(`accessibility ${scores.accessibility} < 1`);
    }
    if (typeof scores["best-practices"] === "number" && scores["best-practices"] < 1) {
      failures.push(`best-practices ${scores["best-practices"]} < 1`);
    }
    if (typeof scores.seo === "number" && scores.seo < 0.9) {
      failures.push(`seo ${scores.seo} < 0.9`);
    }
    if (clickToStudioMs > MAX_CLICK_TO_STUDIO_MS) {
      failures.push(`click -> AI studio ${clickToStudioMs}ms > ${MAX_CLICK_TO_STUDIO_MS}ms`);
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.kill();
  }

  if (failures.length > 0) {
    console.error("PASSPORT STEP 2 LIGHTHOUSE FAILED:");
    for (const failure of failures) console.error(` - ${failure}`);
    process.exitCode = 1;
    return;
  }
  console.log("PASSPORT STEP 2 LIGHTHOUSE PASSED");
}

main().catch((error) => {
  console.error("PASSPORT STEP 2 LIGHTHOUSE ERROR:", error);
  process.exitCode = 1;
});
