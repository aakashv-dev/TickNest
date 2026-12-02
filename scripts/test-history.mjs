import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const rootDir = process.cwd();
const srcDir = path.join(rootDir, "src");
const profileDir = path.join(os.tmpdir(), `ticknest-history-test-${Date.now()}`);

const candidates = [
  path.join(process.env["ProgramFiles(x86)"] || "", "Microsoft", "Edge", "Application", "msedge.exe"),
  path.join(process.env.ProgramFiles || "", "Microsoft", "Edge", "Application", "msedge.exe"),
  path.join(process.env.LOCALAPPDATA || "", "Microsoft", "Edge", "Application", "msedge.exe"),
];
const edge = candidates.find((candidate) => candidate && fs.existsSync(candidate));
if (!edge) throw new Error("Microsoft Edge not found");

const appHtml = fs.readFileSync(path.join(srcDir, "index.html"), "utf8");

const stub = `
<script>
(() => {
  const DAY = 24 * 60 * 60 * 1000;
  const now = Date.now();
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const start = todayStart.getTime();

  const make = (id, title, createdAt, completedAt = null) => ({ id, title, createdAt, completedAt });

  let store = {
    version: 2,
    settings: { historyRetentionDays: 30 },
    tasks: [
      make("active", "Active task", now - 5000),
      make("today-1", "Today one", now - 9000, start + 120000),
      make("today-2", "Today two", now - 8000, start + 60000),
      make("yesterday", "Yesterday one", start - 20 * 60 * 60 * 1000, start - 12 * 60 * 60 * 1000),
      make("old", "Twenty days ago", start - 20 * DAY, start - 19 * DAY),
      make("ancient", "Forty five days ago", start - 45 * DAY, start - 44 * DAY),
    ],
  };

  const clone = () => JSON.parse(JSON.stringify(store));
  const pruneStore = () => {
    const cutoff = Date.now() - store.settings.historyRetentionDays * DAY;
    store.tasks = store.tasks.filter(
      (task) => task.completedAt == null || task.completedAt >= cutoff
    );
  };
  window.__viewCalls = [];

  window.__TAURI__ = {
    core: {
      invoke: async (command, args = {}) => {
        if (command === "get_state") {
          pruneStore();
          return clone();
        }
        if (command === "take_recovery_notice") return null;

        if (command === "set_view") {
          window.__viewCalls.push(args.view);
        } else if (command === "restore_task") {
          const position = store.tasks.findIndex((task) => task.id === args.id);
          if (position >= 0) {
            const [task] = store.tasks.splice(position, 1);
            task.completedAt = null;
            store.tasks.unshift(task);
          }
        } else if (command === "delete_task") {
          store.tasks = store.tasks.filter((task) => task.id !== args.id);
        } else if (command === "set_retention_days") {
          store.settings.historyRetentionDays = args.days;
          pruneStore();
        } else if (command === "clear_history") {
          store.tasks = store.tasks.filter((task) => task.completedAt == null);
        }

        return clone();
      },
    },
    event: {
      listen: async () => () => {},
    },
  };
})();
</script>`;

const test = `
<script>
(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const rows = () => [...document.querySelectorAll(".history-item")];
  const titles = () => rows().map((row) => row.querySelector(".history-title").textContent);
  const results = {};

  await wait(400);

  document.querySelector("#history-button").click();
  await wait(500);

  results.historyVisible = !document.querySelector("#history-view").hidden;
  results.compactHidden = document.querySelector("#compact-view").hidden;
  results.initialCount = rows().length;
  results.initialTitles = titles();
  results.groups = [...document.querySelectorAll(".history-group-label")].map((node) => node.textContent);
  results.todayStat = document.querySelector("#stat-today").textContent;
  results.weekStat = document.querySelector("#stat-week").textContent;
  results.streakStat = document.querySelector("#stat-streak").textContent;
  results.retentionValue = document.querySelector("#retention-select").value;
  results.subtitle = document.querySelector("#history-subtitle").textContent;
  results.countLabel = document.querySelector("#history-count").textContent;

  rows()[0].querySelector(".restore-button").click();
  await wait(400);
  results.afterRestoreCount = rows().length;
  results.afterRestoreTitles = titles();
  results.afterRestoreToast = document.querySelector("#history-toast").textContent;
  results.compactAfterRestore = [...document.querySelectorAll(".task-item .task-title")].map(
    (node) => node.textContent
  );

  rows()[0].querySelector(".delete-button").click();
  results.deleteConfirmText = rows()[0].querySelector(".delete-button").textContent.trim();
  rows()[0].querySelector(".delete-button").click();
  await wait(400);
  results.afterDeleteCount = rows().length;
  results.afterDeleteTitles = titles();

  const select = document.querySelector("#retention-select");
  select.value = "7";
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(200);
  results.confirmVisible = !document.querySelector("#retention-confirm").hidden;
  results.confirmText = document.querySelector("#retention-confirm-text").textContent;
  results.selectAfterPrompt = select.value;
  results.rowsWhileConfirming = rows().length;

  document.querySelector("#retention-cancel").click();
  await wait(200);
  results.confirmHiddenAfterCancel = document.querySelector("#retention-confirm").hidden;
  results.afterCancelCount = rows().length;

  select.value = "7";
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(200);
  document.querySelector("#retention-confirm-delete").click();
  await wait(400);
  results.afterRetentionCount = rows().length;
  results.afterRetentionTitles = titles();
  results.afterRetentionSubtitle = document.querySelector("#history-subtitle").textContent;
  results.retentionToast = document.querySelector("#history-toast").textContent;

  document.querySelector("#clear-history").click();
  results.clearConfirmText = document.querySelector("#clear-history").textContent.trim();
  document.querySelector("#clear-history").click();
  await wait(400);
  results.afterClearCount = rows().length;
  results.emptyVisible = !document.querySelector("#history-empty").hidden;
  results.clearDisabled = document.querySelector("#clear-history").disabled;

  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await wait(400);
  results.backToCompact = !document.querySelector("#compact-view").hidden;
  results.historyHidden = document.querySelector("#history-view").hidden;
  results.viewCalls = window.__viewCalls;

  const failures = [];
  const check = (name, actual, expected) => {
    const actualJson = JSON.stringify(actual);
    const expectedJson = JSON.stringify(expected);
    if (actualJson !== expectedJson) {
      failures.push(name + ": expected " + expectedJson + ", got " + actualJson);
    }
  };

  check("history opened", results.historyVisible, true);
  check("compact hidden", results.compactHidden, true);
  check("initial count", results.initialCount, 4);
  check("today group first", results.groups[0], "Today");
  check("yesterday group second", results.groups[1], "Yesterday");
  check("today stat", results.todayStat, "2");
  check("week stat", results.weekStat, "3");
  check("streak stat", results.streakStat, "2");
  check("retention select", results.retentionValue, "30");
  check("subtitle", results.subtitle, "Completed tasks from the last 30 days");
  check("restore removes row", results.afterRestoreCount, 3);
  check("restore toast", results.afterRestoreToast, "Task restored");
  check("restore returns task to active list", results.compactAfterRestore[0], "Today one");
  check("delete asks for confirmation", results.deleteConfirmText, "Sure?");
  check("delete removes row", results.afterDeleteCount, 2);
  check("retention confirmation shown", results.confirmVisible, true);
  check("retention confirmation mentions the count", results.confirmText.includes("1 completed task"), true);
  check("select reverts while confirming", results.selectAfterPrompt, "30");
  check("rows unchanged while confirming", results.rowsWhileConfirming, 2);
  check("cancel hides confirmation", results.confirmHiddenAfterCancel, true);
  check("cancel keeps rows", results.afterCancelCount, 2);
  check("retention prunes rows", results.afterRetentionCount, 1);
  check("retention toast reports deletion", results.retentionToast, "Deleted 1 older task · keeping 7 days");
  check("retention subtitle updates", results.afterRetentionSubtitle, "Completed tasks from the last 7 days");
  check("clear asks for confirmation", results.clearConfirmText, "Click again to confirm");
  check("clear removes rows", results.afterClearCount, 0);
  check("empty state visible", results.emptyVisible, true);
  check("clear button disabled", results.clearDisabled, true);
  check("escape returns to compact", results.backToCompact, true);
  check("history hidden after escape", results.historyHidden, true);
  check("view calls", results.viewCalls, ["history", "compact"]);

  results.failures = failures;

  const pre = document.createElement("pre");
  pre.id = "test-results";
  pre.textContent = JSON.stringify(results, null, 2);
  document.body.appendChild(pre);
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
