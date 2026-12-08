import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { test } from "node:test";
import { webkit, type Page } from "playwright";

const ua =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

test("the game still takes taps after rotating to a short iPhone landscape", async () => {
  const server = await startDev();
  const browser = await webkit.launch();
  try {
    const page = await browser.newPage({
      userAgent: ua,
      viewport: { width: 402, height: 874 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => {
      if (error.message.includes("audio device")) return;
      errors.push(error.message);
    });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#role-shatter");
    await page.setViewportSize({ width: 874, height: 292 });
    await page.evaluate(() => {
      window.dispatchEvent(new Event("resize"));
      window.dispatchEvent(new Event("orientationchange"));
    });
    await page.waitForTimeout(200);

    const frame = await page.evaluate(() => {
      const view = window.visualViewport;
      const style = getComputedStyle(document.documentElement);
      const app = document.querySelector("#app")?.getBoundingClientRect();
      return {
        top: style.getPropertyValue("--vv-top").trim(),
        height: style.getPropertyValue("--vv-h").trim(),
        appH: Math.round(app?.height ?? 0),
        viewH: Math.round(view?.height ?? 0),
      };
    });
    assert.equal(frame.top, "0px");
    assert.equal(frame.height, `${frame.viewH}px`);
    assert.equal(frame.appH, frame.viewH);

    for (const selector of ["#role-builder", "#role-shatter", "#role-ember"]) {
      assert.equal(await hit(page, selector), "self", selector);
    }
    await tap(page, "#role-shatter");
    await page.waitForSelector("#role-picker", { state: "hidden" });
    for (const selector of ["#stick", "#skills", "#role-switch", "#shake-toggle", ".skill[data-slot='1']"]) {
      assert.equal(await hit(page, selector), "self", selector);
    }
    const piled = await page.evaluate(() => {
      const nodes = ["#stick", "#skills", "#role-switch", "#shake-toggle"].map((sel) => {
        const node = document.querySelector(sel);
        const r = node?.getBoundingClientRect();
        return { id: sel, x: r?.x ?? 0, y: r?.y ?? 0, w: r?.width ?? 0, h: r?.height ?? 0 };
      });
      const hits: string[] = [];
      for (let i = 0; i < nodes.length; i += 1) {
        for (let j = i + 1; j < nodes.length; j += 1) {
          const a = nodes[i];
          const b = nodes[j];
          if (!a || !b) continue;
          const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
          if (overlap) hits.push(`${a.id}:${b.id}`);
        }
      }
      return hits;
    });
    assert.deepEqual(piled, []);
    const before = await page.getAttribute("#shake-toggle", "aria-pressed");
    await tap(page, "#shake-toggle");
    const after = await page.getAttribute("#shake-toggle", "aria-pressed");
    assert.notEqual(after, before);
    await page.screenshot({ path: "/opt/cursor/artifacts/game-iphone-landscape.png" });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.stop();
  }
});

async function hit(page: Page, selector: string): Promise<string> {
  return page.evaluate((sel) => {
    const node = document.querySelector(sel);
    if (!(node instanceof HTMLElement)) return "missing";
    const box = node.getBoundingClientRect();
    const cx = Math.round(box.left + box.width / 2);
    const cy = Math.round(box.top + box.height / 2);
    if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) return "clipped";
    const target = document.elementFromPoint(cx, cy);
    return target === node || node.contains(target) ? "self" : target instanceof Element ? target.id || target.tagName : "none";
  }, selector);
}

async function tap(page: Page, selector: string): Promise<void> {
  const point = await page.evaluate((sel) => {
    const node = document.querySelector(sel);
    if (!(node instanceof HTMLElement)) return null;
    const box = node.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }, selector);
  assert.ok(point, selector);
  await page.touchscreen.tap(point.x, point.y);
}

function startDev(): Promise<{ url: string; stop: () => void }> {
  const port = 5213;
  const child: ChildProcess = spawn(
    "npx",
    ["vite", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    { cwd: new URL("..", import.meta.url), stdio: "ignore" },
  );
  const url = `http://127.0.0.1:${port}/`;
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
  throw new Error(`game page did not open at ${url}`);
}
