import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const rootDir = process.cwd();
const srcDir = path.join(rootDir, "src");
const outDir = path.join(rootDir, "store", "screenshots");
const shotsDir = path.join(os.tmpdir(), `ticknest-shots-${Date.now()}`);
const edgeProfileDir = path.join(os.tmpdir(), `ticknest-edge-${Date.now()}`);

const SAMPLE_TASKS = [
  { title: "Review pull requests" },
  { title: "Buy groceries" },
  { title: "Ship TickNest v0.2.0" },
  { title: "Plan weekend trip" },
  { title: "Read 20 pages" },
];

const SAMPLE_HISTORY = [
  { title: "Review pull requests", daysAgo: 0, hoursAgo: 1 },
  { title: "Email the client", daysAgo: 0, hoursAgo: 3 },
  { title: "Buy groceries", daysAgo: 0, hoursAgo: 5 },
  { title: "Ship TickNest v0.2.0", daysAgo: 0, hoursAgo: 7 },
  { title: "Plan weekend trip", daysAgo: 1, hoursAgo: 2 },
  { title: "Read 20 pages", daysAgo: 1, hoursAgo: 6 },
  { title: "Book dentist appointment", daysAgo: 2, hoursAgo: 3 },
  { title: "Water the plants", daysAgo: 2, hoursAgo: 8 },
  { title: "Refactor the tray menu", daysAgo: 3, hoursAgo: 4 },
  { title: "Write release notes", daysAgo: 3, hoursAgo: 9 },
];

const STATES = [
  {
    id: "main",
    file: "01-main.png",
    title: "Capture tasks in seconds",
    subtitle: "A tray-first to-do list that stays out of your way. Add a task, tick it off, and move on.",
  },
  {
    id: "completed",
    file: "02-completed.png",
    title: "Check it off. Move on.",
    subtitle: "A satisfying tick, then it's out of your list. No ceremony.",
  },
  {
    id: "drag",
    file: "03-reorder.png",
    title: "Drag to reorder.",
    subtitle: "Move tasks by the handle and put the next thing first.",
  },
  {
    id: "empty",
    file: "04-empty.png",
    title: "So empty. So ready.",
    subtitle: "Add your first task and start ticking things off.",
  },
  {
    id: "history",
    file: "05-history.png",
    title: "Every finished task, kept.",
    subtitle: "Browse completed tasks by day, restore one in a click, or delete it for good.",
    width: 780,
    height: 660,
    layout: "wide",
  },
];

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function findEdge() {
  const candidates = [
    path.join(process.env["ProgramFiles(x86)"] || "", "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(process.env.ProgramFiles || "", "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(process.env.LOCALAPPDATA || "", "Microsoft", "Edge", "Application", "msedge.exe"),
  ];

  const edge = candidates.find((candidate) => candidate && fs.existsSync(candidate));
  if (!edge) {
    throw new Error("Microsoft Edge was not found. Install Edge or adjust the path in this script.");
  }

  return edge;
}

const appHtml = fs.readFileSync(path.join(srcDir, "index.html"), "utf8");

const stubScript = `
<script>
(() => {
  const sample = ${JSON.stringify(SAMPLE_TASKS)};
  const history = ${JSON.stringify(SAMPLE_HISTORY)};
  const now = Date.now();
  const getState = () => new URLSearchParams(location.search).get("state") || "main";

  const historyTasks = history.map((entry, index) => {
    const completedAt = now - entry.daysAgo * 86400000 - entry.hoursAgo * 3600000;
    return {
      id: "history-" + index,
      title: entry.title,
      createdAt: completedAt - (3 + index) * 86400000,
      completedAt,
    };
  });

  window.__TAURI__ = {
    core: {
      invoke: async (command) => {
        if (command === "get_state") {
          const state = getState();

          if (state === "history") {
            return {
              version: 2,
              settings: { historyRetentionDays: 30 },
              tasks: historyTasks,
            };
          }

          const isEmpty = state === "empty";
          return {
            version: 2,
            settings: { historyRetentionDays: 30 },
            tasks: isEmpty
              ? []
              : sample.map((task, index) => ({
                  id: "sample-" + index,
                  title: task.title,
                  createdAt: Date.now() - (index + 1) * 60000,
                  completedAt: null,
                })),
          };
        }
        return null;
      },
    },
    event: {
      listen: async () => () => {},
    },
  };
})();
</script>`;

const stateScript = `
<script>
(async () => {
  const state = new URLSearchParams(location.search).get("state") || "main";
  if (document.fonts && document.fonts.ready) {
    try { await document.fonts.ready; } catch (_) {}
  }
  await new Promise((resolve) => setTimeout(resolve, 400));

  if (state === "history") {
    document.querySelector("#history-button").click();
    await new Promise((resolve) => setTimeout(resolve, 900));
    return;
  }

  const items = [...document.querySelectorAll(".task-item")];

  if (state === "completed" && items[1]) {
    items[1].classList.add("completed", "is-completing");
  }

  if (state === "drag" && items[2]) {
    const item = items[2];
    const rect = item.getBoundingClientRect();
    const clone = item.cloneNode(true);
    clone.classList.add("drag-clone");
    clone.style.width = rect.width + "px";
    clone.style.height = rect.height + "px";
    clone.style.left = rect.left + "px";

    const placeholder = document.createElement("div");
    placeholder.className = "task-placeholder";
    placeholder.style.height = rect.height + "px";
    item.parentNode.insertBefore(placeholder, item);
    item.style.display = "none";

    const lastItem = items[items.length - 1];
    clone.style.top = (lastItem.getBoundingClientRect().bottom + 12) + "px";
    document.body.appendChild(clone);
  }
})();
</script>`;

const harnessHtml = appHtml
  .replace("<body>", `<body>${stubScript}`)
  .replace("</body>", `${stateScript}</body>`);

function marketingHtml(stateId) {
  const state = STATES.find((item) => item.id === stateId) || STATES[0];

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; width: 1920px; height: 1080px; overflow: hidden; }
  body {
    position: relative;
    background: linear-gradient(135deg, #F7CE84 0%, #F8A903 100%);
    font-family: "Segoe UI", system-ui, sans-serif;
  }
  .orb { position: absolute; border-radius: 50%; background: rgba(255, 255, 255, 0.18); }
  .orb-a { width: 620px; height: 620px; right: -180px; top: -220px; }
  .orb-b { width: 320px; height: 320px; left: -120px; bottom: -140px; background: rgba(255, 255, 255, 0.12); }
  .brand {
    position: absolute; left: 96px; top: 64px; display: flex; align-items: center; gap: 14px;
    color: #4F3517; font-size: 30px; font-weight: 700; letter-spacing: 0.2px;
  }
  .brand img { width: 42px; height: 42px; display: block; }
  .copy { position: absolute; left: 104px; top: 318px; width: 820px; }
  h1 { margin: 0 0 26px; font-size: 74px; line-height: 1.03; color: #4F3517; letter-spacing: -1.5px; }
  p { margin: 0; max-width: 700px; font-size: 30px; line-height: 1.42; color: #704F23; }
  .shot { position: absolute; right: 118px; top: 122px; width: 540px; height: 836px; filter: drop-shadow(0 34px 64px rgba(79, 53, 23, 0.28)); }
  .shot.wide { right: 80px; top: 168px; width: 880px; height: 745px; }
  .shot img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .foot {
    position: absolute; left: 104px; bottom: 96px; display: flex; align-items: center; gap: 10px;
    font-size: 20px; font-weight: 600; color: #704F23; opacity: 0.9;
  }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: #4F3517; opacity: 0.55; }
</style>
</head>
<body>
  <div class="orb orb-a"></div>
  <div class="orb orb-b"></div>
  <div class="brand"><img src="/icons/ticknest-mark.svg" alt="">TickNest</div>
  <div class="copy">
    <h1>${escapeHtml(state.title)}</h1>
    <p>${escapeHtml(state.subtitle)}</p>
  </div>
  <div class="shot${state.layout === "wide" ? " wide" : ""}"><img src="/__shots/${state.id}.png" alt="TickNest app"></div>
  <div class="foot"><span class="dot"></span>TickNest for Windows</div>
</body>
</html>`;
}

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      const url = new URL(request.url, `http://${request.headers.host}`);

      if (url.pathname === "/__screenshot.html") {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        response.end(harnessHtml);
        return;
      }

      if (url.pathname === "/__marketing.html") {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        response.end(marketingHtml(url.searchParams.get("state") || "main"));
        return;
      }

      if (url.pathname === "/__frame.html") {
        const state = encodeURIComponent(url.searchParams.get("state") || "main");
        const frameWidth = Number(url.searchParams.get("w") || 360);
        const frameHeight = Number(url.searchParams.get("h") || 557);
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        response.end(`<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; }
  iframe { display: block; width: ${frameWidth}px; height: ${frameHeight}px; border: 0; background: transparent; }
</style>
</head>
<body><iframe src="/__screenshot.html?state=${state}" scrolling="no"></iframe></body>
</html>`);
        return;
      }

      if (url.pathname.startsWith("/__shots/")) {
        const shotPath = path.join(shotsDir, path.basename(url.pathname));
        if (fs.existsSync(shotPath)) {
          response.writeHead(200, { "Content-Type": "image/png" });
          fs.createReadStream(shotPath).pipe(response);
          return;
        }
        response.writeHead(404);
        response.end();
        return;
      }

      const relativePath = decodeURIComponent(url.pathname).replace(/^\/+/, "");
      const filePath = path.resolve(srcDir, relativePath || "index.html");

      if (!filePath.startsWith(srcDir + path.sep) && filePath !== srcDir) {
        response.writeHead(403);
        response.end();
        return;
      }

      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        response.writeHead(404);
        response.end();
        return;
      }

      const contentTypes = {
        ".html": "text/html; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".otf": "font/otf",
        ".woff": "font/woff",
        ".woff2": "font/woff2",
      };

      response.writeHead(200, {
        "Content-Type": contentTypes[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      });
      fs.createReadStream(filePath).pipe(response);
    });

    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function capture(edge, url, outPath, width, height, scale, transparent) {
  const args = [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    `--user-data-dir=${edgeProfileDir}`,
    `--force-device-scale-factor=${scale}`,
    `--window-size=${width},${height}`,
    "--virtual-time-budget=4000",
    "--run-all-compositor-stages-before-draw",
  ];

  if (transparent) {
    args.push("--default-background-color=00000000");
  }

  args.push(`--screenshot=${outPath}`, url);

  return new Promise((resolve, reject) => {
    const child = spawn(edge, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0 && fs.existsSync(outPath)) {
        resolve();
      } else {
        reject(new Error(`Edge screenshot failed (exit ${code}): ${stderr.slice(0, 800)}`));
      }
    });
  });
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.mkdirSync(edgeProfileDir, { recursive: true });

  const edge = findEdge();
  const server = await startServer();
  const port = server.address().port;

  try {
    for (const state of STATES) {
      const appShot = path.join(shotsDir, `${state.id}.png`);
      const width = state.width || 360;
      const height = state.height || 557;

      await capture(
        edge,
        `http://127.0.0.1:${port}/__frame.html?state=${state.id}&w=${width}&h=${height}`,
        appShot,
        width,
        height,
        2,
        true
      );

      await capture(
        edge,
        `http://127.0.0.1:${port}/__marketing.html?state=${state.id}`,
        path.join(outDir, state.file),
        1920,
        1080,
        1,
        false
      );

      console.log(`Created store/screenshots/${state.file}`);
    }
  } finally {
    server.close();
    fs.rmSync(shotsDir, { recursive: true, force: true });
    try {
      fs.rmSync(edgeProfileDir, { recursive: true, force: true });
    } catch (_) {}
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
