import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const rootDir = process.cwd();
const srcDir = path.join(rootDir, "src");
const profileDir = path.join(os.tmpdir(), `ticknest-clamp-test-${Date.now()}`);

const candidates = [
  path.join(process.env["ProgramFiles(x86)"] || "", "Microsoft", "Edge", "Application", "msedge.exe"),
  path.join(process.env.ProgramFiles || "", "Microsoft", "Edge", "Application", "msedge.exe"),
  path.join(process.env.LOCALAPPDATA || "", "Microsoft", "Edge", "Application", "msedge.exe"),
];
const edge = candidates.find((candidate) => candidate && fs.existsSync(candidate));
if (!edge) throw new Error("Microsoft Edge not found");

const appHtml = fs.readFileSync(path.join(srcDir, "index.html"), "utf8");
const longTitle = Array.from({ length: 10 }, (_, index) => `Long note line ${index + 1}`).join("\n");

const stub = `
<script>
(() => {
  const now = Date.now();
  const task = (id, title) => ({ id, title, createdAt: now - 60000, completedAt: null });
  const state = {
    version: 2,
    settings: { historyRetentionDays: 30 },
    tasks: [
      task("short", "Short note"),
      task("long", ${JSON.stringify(longTitle)}),
    ],
  };
  window.__TAURI__ = {
    core: { invoke: async (command) => command === "take_recovery_notice" ? null : JSON.parse(JSON.stringify(state)) },
    event: { listen: async () => () => {} },
  };
})();
</script>`;

const test = `
<script>
(async () => {
  try {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const results = {};

  await wait(600);
  const rows = [...document.querySelectorAll(".task-item")];
  const shortToggle = rows[0].querySelector(".note-toggle");
  const longRow = rows[1];
  const longToggle = longRow.querySelector(".note-toggle");
  const longTitleEl = longRow.querySelector(".task-title");
  const lineHeight = parseFloat(getComputedStyle(longTitleEl).lineHeight);

  results.shortHidden = shortToggle.hidden;
  results.longVisible = !longToggle.hidden;
  results.buttonLabel = longToggle.getAttribute("aria-label");
  results.iconDown = (longToggle.querySelector("img")?.getAttribute("src") || "").includes("chevron-down");
  results.clampedClass = longTitleEl.classList.contains("note-clamped");
  results.expandedClass = longTitleEl.classList.contains("note-expanded");
  results.clampedHeight = longTitleEl.clientHeight;
  results.lineHeight = lineHeight;
  results.clampedToFive = longTitleEl.clientHeight <= lineHeight * 5 + 2;
  results.buttonWidth = longToggle.offsetWidth;
  results.titleWidth = longTitleEl.offsetWidth;
  results.cardWidth = longRow.offsetWidth;
  results.fullWidth = longToggle.offsetWidth >= longTitleEl.offsetWidth - 2;
  results.fullCardWidth = Math.abs(longToggle.offsetWidth - longRow.offsetWidth) <= 2;
  results.buttonHeight = longToggle.offsetHeight;
  results.shortHeight = longToggle.offsetHeight <= 20;

  longTitleEl.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  await wait(320);
  results.expandedByTitle = longTitleEl.classList.contains("note-expanded");
  results.buttonLabelAfterTitle = longToggle.getAttribute("aria-label");
  results.iconUp = (longToggle.querySelector("img")?.getAttribute("src") || "").includes("chevron-up");

  longToggle.click();
  await wait(250);
  results.collapsedFromButton = !longTitleEl.classList.contains("note-expanded");

  longToggle.click();
  await wait(250);
  results.expandedClassAfter = longTitleEl.classList.contains("note-expanded");
  results.expandedLabel = longToggle.getAttribute("aria-label");
  results.expandedIconUp = (longToggle.querySelector("img")?.getAttribute("src") || "").includes("chevron-up");
  results.expandedHeight = longTitleEl.clientHeight;
  results.expandedTaller = longTitleEl.clientHeight > lineHeight * 5 + 2;

  longToggle.click();
  await wait(250);
  results.collapsedAgain = !longTitleEl.classList.contains("note-expanded");
  results.collapsedLabel = longToggle.getAttribute("aria-label");
  results.collapsedIconDown = (longToggle.querySelector("img")?.getAttribute("src") || "").includes("chevron-down");
  results.collapsedHeight = longTitleEl.clientHeight;

  const failures = [];
  const check = (name, actual, expected) => {
    const actualJson = JSON.stringify(actual);
    const expectedJson = JSON.stringify(expected);
    if (actualJson !== expectedJson) {
      failures.push(name + ": expected " + expectedJson + ", got " + actualJson);
    }
  };

  check("short note has no toggle", results.shortHidden, true);
  check("long note shows toggle", results.longVisible, true);
  check("toggle starts as Show more", results.buttonLabel, "Show more");
  check("toggle starts with down chevron", results.iconDown, true);
  check("long note is clamped", results.clampedClass, true);
  check("long note starts collapsed", results.expandedClass, false);
  check("clamped to five lines", results.clampedToFive, true);
  check("button spans full width", results.fullWidth, true);
  check("button spans the task card", results.fullCardWidth, true);
  check("button is short", results.shortHeight, true);
  check("clicking the note expands it", results.expandedByTitle, true);
  check("label after title expand", results.buttonLabelAfterTitle, "Show less");
  check("chevron flips up", results.iconUp, true);
  check("button collapses the note", results.collapsedFromButton, true);
  check("expands on click", results.expandedClassAfter, true);
  check("expanded label", results.expandedLabel, "Show less");
  check("expanded chevron is up", results.expandedIconUp, true);
  check("expanded is taller", results.expandedTaller, true);
  check("collapses on second click", results.collapsedAgain, true);
  check("collapsed label", results.collapsedLabel, "Show more");
  check("collapsed chevron is down", results.collapsedIconDown, true);
  check("collapsed height restored", results.collapsedHeight <= results.lineHeight * 5 + 2, true);

  results.failures = failures;

  const pre = document.createElement("pre");
  pre.id = "test-results";
  pre.textContent = JSON.stringify(results, null, 2);
  document.body.appendChild(pre);
  } catch (error) {
    const pre = document.createElement("pre");
    pre.id = "test-results";
    pre.textContent = JSON.stringify({ error: String(error), stack: error && error.stack }, null, 2);
    document.body.appendChild(pre);
  }
})();
</script>`;

const harness = appHtml.replace("<body>", `<body>${stub}`).replace("</body>", `${test}</body>`);

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      const url = new URL(request.url, `http://${request.headers.host}`);

      if (url.pathname === "/test.html") {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        response.end(harness);
        return;
      }

      const relativePath = decodeURIComponent(url.pathname).replace(/^\/+/, "");
      const filePath = path.resolve(srcDir, relativePath || "index.html");

      if (!filePath.startsWith(srcDir + path.sep) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        response.writeHead(404);
        response.end();
        return;
      }

      const types = {
        ".css": "text/css; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".otf": "font/otf",
        ".woff": "font/woff",
        ".woff2": "font/woff2",
      };
      response.writeHead(200, {
        "Content-Type": types[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      });
      fs.createReadStream(filePath).pipe(response);
    });

    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function main() {
  fs.mkdirSync(profileDir, { recursive: true });
  const server = await startServer();
  const port = server.address().port;

  try {
    const args = [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      `--user-data-dir=${profileDir}`,
      "--virtual-time-budget=20000",
      "--dump-dom",
      `http://127.0.0.1:${port}/test.html`,
    ];

    const dom = await new Promise((resolve, reject) => {
      const child = spawn(edge, args, { stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
      child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
      child.on("error", reject);
      child.on("exit", (code) => {
        if (code === 0) resolve(stdout);
        else reject(new Error(`Edge failed (${code}): ${stderr.slice(0, 500)}`));
      });
    });

    const match = dom.match(/<pre id="test-results">([\s\S]*?)<\/pre>/);
    if (!match) {
      console.error("No test results found in DOM.");
      process.exit(1);
    }
    const json = match[1]
      .replaceAll("&quot;", '"')
      .replaceAll("&amp;", "&")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">");
    console.log(json);

    const parsed = JSON.parse(json);
    if (parsed.failures && parsed.failures.length > 0) {
      console.error(`\n${parsed.failures.length} assertion(s) failed.`);
      process.exitCode = 1;
    }
  } finally {
    server.close();
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
