import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { preview } from "vite";

// Real Standard entry and Document PiP; all external reads are synthetic.
const site = await preview({ configFile: false, build: { outDir: "dist/Standard" }, preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ channel: "msedge", headless: true });
const results = [];
const output = "../.artifacts/fuel-ui";
await mkdir(output, { recursive: true });
try {
  for (const locale of ["zh-CN", "zh-Hant", "en"]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem("bomana:dau:disabled:v1", "1");
      localStorage.setItem("bomana:web:pip-risk-consent:v1", "accepted");
      const localFetch = fetch.bind(window), started = Date.now();
      window.__fuelMode = "low";
      window.fetch = (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input, location.href);
        if (url.origin === location.origin) return localFetch(input, init);
        const elapsed = Date.now() - started;
        if (url.pathname.endsWith("/capabilities")) return Promise.resolve(Response.json({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false, bridge_version: "1.0.0" }));
        if (url.pathname.endsWith("/indicators")) return Promise.resolve(Response.json({ valid: true, type: "saab_jas39c", compass1: 0 }));
        if (url.pathname.endsWith("/state")) {
          const state = { valid: true, "IAS, km/h": 700, "TAS, km/h": 720, "H, m": 3000, "Vy, m/s": 0,
            "Mfuel, kg": 100 - elapsed / 1000000, "Mfuel0, kg": 150, "throttle 1, %": 90, "thrust 1, kgs": 3600, "gear, %": 0 };
          if (window.__fuelMode === "missing") delete state["Mfuel, kg"];
          if (window.__fuelMode === "maneuver") {
            state["Vy, m/s"] = Math.sin(elapsed / 400) > 0 ? 30 : -30;
            state["IAS, km/h"] = 700 + 150 * Math.sin(elapsed / 600);
            state["H, m"] = 3000 + 600 * Math.sin(elapsed / 900);
          }
          if (window.__fuelMode === "off") { state["Mfuel, kg"] = 99; state["throttle 1, %"] = 0; state["thrust 1, kgs"] = 0; }
          return Promise.resolve(Response.json(state));
        }
        if (url.pathname.endsWith("/map-objects")) return Promise.resolve(Response.json([
          { type: "player", x: .5, y: .5 - elapsed * .000002, dx: 0, dy: -1 },
          { type: "airfield", side: "friendly", sx: .5, sy: .3, ex: .5, ey: .2 }]));
        if (url.pathname.endsWith("/map-info")) return Promise.resolve(Response.json({ valid: true, map_min: [-50000, -50000], map_max: [50000, 50000] }));
        return Promise.reject(new TypeError("External services disabled in fuel smoke"));
      };
    });
    await page.goto(site.resolvedUrls.local[0]);
    await page.locator('body[data-edition="Standard"]').waitFor();
    await page.evaluate(locale => { document.documentElement.lang = locale; }, locale);
    await page.waitForFunction(() => document.querySelector("#fuel-rate")?.textContent.includes("0.06 kg/min"), undefined, { timeout: 15000 });
    assert.equal(await page.locator("#fuel-source").innerText(), ({ "zh-CN": "实测", "zh-Hant": "實測", en: "Measured" })[locale]);
    const lowText = await page.locator("#fuel-panel").innerText();
    assert.ok(!lowText.includes("·") && !lowText.includes("Infinity"));
    for (const [width, height] of [[1440, 900], [390, 844], [320, 700]]) {
      await page.setViewportSize({ width, height });
      const visible = await page.locator("#fuel-panel").evaluate(root => {
        const box = root.getBoundingClientRect();
        return { inside: box.x >= 0 && box.right <= innerWidth + 1,
          fields: [...root.querySelectorAll("#fuel-current-total,#fuel-source,#fuel-rate,#return-fuel,#fuel-balance")].map(el => {
            const rect = el.getBoundingClientRect(), style = getComputedStyle(el);
            return { text: el.textContent, visible: rect.width > 0 && rect.height > 0 && style.visibility !== "hidden",
              fits: el.scrollWidth <= el.clientWidth + 1 || style.whiteSpace !== "nowrap" };
          }) };
      });
      assert.ok(visible.inside && visible.fields.every(field => field.visible && field.fits), JSON.stringify(visible));
      await page.locator("#fuel-panel").screenshot({ path: `${output}/${locale}-${width}.png` });
      results.push({ locale, width, fields: visible.fields });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    if (await page.locator("#pip-heading-canvas").getAttribute("data-mode") !== "landing") {
      await page.getByRole("region", { name: "降落辅助" }).getByRole("button", { name: "开启", exact: true }).click();
    }
    const opening = page.context().waitForEvent("page");
    await page.locator("#toggle-pip").click();
    const pip = await opening;
    await pip.evaluate(locale => { document.documentElement.lang = locale; }, locale);
    for (const [width, height] of [[720, 188], [540, 120]]) {
      await pip.setViewportSize({ width, height });
      await pip.waitForFunction(() => /燃油续航.*(实测|實測|Measured)/.test(document.querySelector("#pip-heading-canvas")?.getAttribute("aria-label") ?? ""));
      const label = await pip.locator("#pip-heading-canvas").getAttribute("aria-label");
      assert.ok(!label.includes("Infinity"));
      assert.equal(await pip.locator("#pip-fuel").count(), 0);
      await pip.screenshot({ path: `${output}/${locale}-pip-${width}x${height}.png` });
      results.push({ locale, pip: [width, height], label });
    }
    // Allow a level-flight reference to be observed before replaying maneuvers.
    await page.waitForFunction(() => /(?:观测|觀測|Observed) (?:1[2-9]|[2-9]\d) /.test(document.querySelector("#fuel-detail")?.textContent ?? ""));
    await page.evaluate(() => { window.__fuelMode = "maneuver"; });
    await page.waitForFunction(() => document.querySelector("#fuel-balance")?.textContent.includes("≈"));
    for (let sample = 0; sample < 20; sample++) {
      await new Promise(resolve => setTimeout(resolve, 150));
      assert.match(await page.locator("#fuel-balance").innerText(), /≈/);
      assert.match(await pip.locator("#pip-heading-canvas").getAttribute("aria-label"), /燃油续航 (?:实测|實測|Measured) \d+/);
    }
    await page.locator("#fuel-panel").screenshot({ path: `${output}/${locale}-maneuver.png` });
    await pip.screenshot({ path: `${output}/${locale}-maneuver-pip.png` });
    results.push({ locale, maneuver: await page.locator("#fuel-panel").innerText(), pip: await pip.locator("#pip-heading-canvas").getAttribute("aria-label") });
    await page.evaluate(() => { window.__fuelMode = "missing"; });
    const unavailable = { "zh-CN": "数据中断", "zh-Hant": "資料中斷", en: "No data" }[locale];
    await page.locator("#fuel-panel").getByText(unavailable, { exact: true }).waitFor();
    await pip.waitForFunction(label => document.querySelector("#pip-heading-canvas")?.getAttribute("aria-label")?.includes(label), unavailable);
    await page.evaluate(() => { window.__fuelMode = "off"; });
    await page.waitForFunction(() => /动力为零|動力為零|Zero output/.test(document.querySelector("#fuel-rate")?.textContent ?? ""));
    assert.deepEqual(errors, []);
    await pip.close(); await page.close();
  }
  await writeFile(`${output}/results.json`, JSON.stringify(results, null, 2));
  console.log("Fuel low burn, maneuver continuity, no-data and zero-output: three locales, desktop/phone/narrow Web and real landing Document PiP passed");
} finally { await browser.close(); await site.close(); }
