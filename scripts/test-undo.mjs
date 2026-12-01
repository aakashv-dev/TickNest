import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const rootDir = process.cwd();
const srcDir = path.join(rootDir, "src");
const profileDir = path.join(os.tmpdir(), `ticknest-undo-test-${Date.now()}`);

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
window.__TAURI__ = {
  core: {
    invoke: async (command) => {
      if (command === "load_tasks") {
        return [{ title: "Alpha" }, { title: "Beta" }, { title: "Gamma" }];
      }
      return null;
    },
  },
};
</script>`;

const test = `
<script>
(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const items = () => [...document.querySelectorAll(".task-item")];
  const toast = document.querySelector("#undo-toast");
  const undo = document.querySelector("#undo-button");
  const results = {};

  await wait(300);
  results.initialTasks = items().length;

  items()[0].querySelector(".tick-box").click();
  await wait(1200);
  results.afterComplete = items().length;
  results.toastVisible = !toast.hidden && toast.classList.contains("show");
  results.toastText = toast.textContent.replace(/\\s+/g, " ").trim();
  results.undoEnabled = !undo.disabled;

  undo.click();
  await wait(400);
  results.afterUndo = items().length;
  results.firstTitle = items()[0]?.querySelector(".task-title")?.textContent ?? null;
  results.toastHiddenAfterUndo = toast.hidden;
  results.undoDisabledAfterUndo = undo.disabled;

  items()[1].querySelector(".tick-box").click();
  await wait(6500);
  results.afterTimeout = items().length;
  results.toastHiddenAfterTimeout = toast.hidden;
  results.undoDisabledAfterTimeout = undo.disabled;

  items()[0].querySelector(".tick-box").click();
  await wait(1200);
  results.afterCompletingFirstAgain = items().length;
  items()[0]?.querySelector(".tick-box")?.click();
  await wait(1200);
  results.afterCompletingSecond = items().length;
  results.emptyStateShown = document.querySelector(".empty-state").classList.contains("show");
  results.undoEnabledAfterSecond = !undo.disabled;

  undo.click();
  await wait(400);
  results.afterUndoSecond = items().length;
  results.restoredTitle = items()[0]?.querySelector(".task-title")?.textContent ?? null;
  results.emptyStateAfterUndo = document.querySelector(".empty-state").classList.contains("show");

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
      "--virtual-time-budget=15000",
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
    console.log(match[1].replaceAll("&quot;", '"').replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">"));
  } finally {
    server.close();
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
