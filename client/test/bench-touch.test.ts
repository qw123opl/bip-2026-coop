import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { test } from "node:test";
import { webkit, type Page } from "playwright";

const ua =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

const controls = [
  "button[data-tri='4000']",
  "button[data-tri='8000']",
  "button[data-tri='15000']",
  "button[data-tex='512']",
  "button[data-tex='1024']",
  "button[data-mat='lambert']",
  "button[data-mat='standard']",
  "button[data-cam='portrait']",
  "button[data-cam='landscape']",
  "button[data-cam='closeB']",
  "button[data-cam='closeC']",
  "button[data-cam='closeD']",
  "#run-matrix",
  "#copy-results",
  "#go-fullscreen",
];

test("iPhone Safari can tap every bench control after rotating to a short landscape", async () => {
  const server = await startDev();
  const browser = await webkit.launch();
  try {
    const page = await browser.newPage({
      userAgent: ua,
      viewport: { width: 402, height: 874 },
      screen: { width: 402, height: 874 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(server.url, { waitUntil: "networkidle" });
    await page.waitForFunction(() => window.__bench.census().players === 4);
    await page.setViewportSize({ width: 874, height: 292 });
    await page.evaluate(() => {
      window.dispatchEvent(new Event("resize"));
      window.dispatchEvent(new Event("orientationchange"));
    });
    await page.waitForTimeout(200);

    const camera = await page.evaluate(() => window.__bench.spec().camera);
    assert.equal(camera, "closeB");

    const summary = await rect(page, "#summary");
    assert.ok(summary.h > 0 && summary.h <= 36, `summary is one line, got ${summary.h}`);
    assert.equal(await page.getAttribute("#summary", "aria-expanded"), "false");
    const stick = await rect(page, "#stick");
    const skills = await rect(page, "#skills");
    assert.equal(intersect(summary, stick), false);
    assert.equal(intersect(summary, skills), false);
    const toolbar = await rect(page, "#toolbar");
    assert.equal(intersect(toolbar, stick), false);
    assert.equal(intersect(toolbar, skills), false);
    assert.equal(await page.locator("#panel").isHidden(), true);
    const piled = await page.evaluate(() => {
      const boxes = [...document.querySelectorAll("#summary, #toolbar, #ios-hint, #stick, #skills")].map((node) => {
        const r = node.getBoundingClientRect();
        return { id: node.id, x: r.x, y: r.y, w: r.width, h: r.height };
      });
      const hits: string[] = [];
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const a = boxes[i];
          const b = boxes[j];
          if (!a || !b) continue;
          const hit = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
          if (hit) hits.push(`${a.id}:${b.id}`);
        }
      }
      return hits;
    });
    assert.deepEqual(piled, []);
    await page.screenshot({ path: "/opt/cursor/artifacts/bench-iphone-landscape.png" });

    for (const selector of controls) {
      const hit = await page.evaluate((sel) => {
        const button = document.querySelector(sel);
        const bar = document.querySelector("#toolbar");
        if (!(button instanceof HTMLElement) || !(bar instanceof HTMLElement)) return "missing";
        const box = button.getBoundingClientRect();
        const view = bar.getBoundingClientRect();
        const delta = box.left - view.left - (view.width - box.width) / 2;
        bar.scrollLeft += delta;
        const next = button.getBoundingClientRect();
        const cx = Math.round(next.left + next.width / 2);
        const cy = Math.round(next.top + next.height / 2);
        const target = document.elementFromPoint(cx, cy);
        const onButton = target === button || button.contains(target);
        return onButton ? "self" : target instanceof Element ? target.id || target.tagName : "none";
      }, selector);
      assert.equal(hit, "self", selector);
    }
    await page.screenshot({ path: "/opt/cursor/artifacts/bench-iphone-toolbar-end.png" });

    await tapControl(page, "button[data-tri='15000']");
    assert.equal(await page.evaluate(() => window.__bench.spec().playerTris), 15000);
    await tapControl(page, "button[data-tex='1024']");
    assert.equal(await page.evaluate(() => window.__bench.spec().texture), 1024);
    await tapControl(page, "button[data-mat='standard']");
    assert.equal(await page.evaluate(() => window.__bench.spec().material), "standard");
    await tapControl(page, "button[data-cam='closeC']");
    assert.equal(await page.evaluate(() => window.__bench.spec().camera), "closeC");
    await tapControl(page, "#go-fullscreen");
    await tapControl(page, "#summary");
    assert.equal(await page.locator("#panel").isHidden(), false);
    const device = await page.locator("#device").innerText();
    assert.match(device, /display-mode (standalone|browser)/);
    const hint = await page.locator("#ios-hint").innerText();
    assert.match(hint, /加入主畫面/);
    assert.equal(await page.locator("#ios-hint").isHidden(), false);
    assert.equal(intersect(await rect(page, "#ios-hint"), stick), false);
    assert.equal(intersect(await rect(page, "#ios-hint"), skills), false);

    await tapControl(page, "#run-matrix");
    await page.waitForFunction(() => document.querySelector("#toolbar")?.hasAttribute("hidden") === true);
    const progress = await page.locator("#run-chip").innerText();
    assert.match(progress, /\d+\/60/);
    assert.equal(errors.length, 0, errors.join("\n"));
  } finally {
    await browser.close();
    server.stop();
  }
});

async function tapControl(page: Page, selector: string): Promise<void> {
  const point = await page.evaluate((sel) => {
    const button = document.querySelector(sel);
    if (!(button instanceof HTMLElement)) return null;
    button.scrollIntoView({ block: "nearest", inline: "center" });
    const next = button.getBoundingClientRect();
    return { x: next.left + next.width / 2, y: next.top + next.height / 2 };
  }, selector);
  assert.ok(point, selector);
  await page.touchscreen.tap(point.x, point.y);
}

async function rect(page: Page, selector: string): Promise<{ x: number; y: number; w: number; h: number }> {
  const box = await page.locator(selector).boundingBox();
  assert.ok(box, selector);
  return { x: box.x, y: box.y, w: box.width, h: box.height };
}

function intersect(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function startDev(): Promise<{ url: string; stop: () => void }> {
  const port = 5211;
  const child: ChildProcess = spawn(
    "npx",
    ["vite", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    { cwd: new URL("..", import.meta.url), stdio: "ignore" },
  );
  const url = `http://127.0.0.1:${port}/bench.html`;
  return waitFor(url).then(() => ({
    url,
    stop() {
      child.kill("SIGTERM");
    },
  }));
}

async function waitFor(url: string): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < 10000) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  throw new Error(`bench page did not open at ${url}`);
}
