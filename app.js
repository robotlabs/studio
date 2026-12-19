// robotlabs studio: the start page. Two tabs: Ideas (works everywhere, also from the phone) and Tools.
// The same files run in two places:
//   online  https://robotlabs.github.io/studio  → Ideas; the tools that run on the Mac are grey, with how to open them
//   on Mac  http://localhost:4240 (the hub serves this folder) → the same, plus the tools live (Start / Open)
import { GitHubStore, AuthError } from "./store.js";
import { openLogin } from "./auth.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const LOCAL = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
const REPO = "robotlabs/ideas";
// Test hook, localhost only: ?api=http://localhost:PORT points the page at the mock GitHub of test/mock-github.js.
const API = (LOCAL && new URLSearchParams(location.search).get("api")) || "https://api.github.com";
const KEY = "studio:key:" + API; // one remembered key per API, so a test never touches the real one
const DEFAULT_TAGS = ["3d", "games", "movie", "comfy"];
// A Mac (an iPad says "Macintosh" too, but has touch points). There "npm start" on a grey tool card is a
// robotlabs-studio:// link: the "robotlabs studio" app (npm run home:mac) starts the hub and opens localhost:4240.
const ON_MAC = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints < 2;
const LAUNCH = "robotlabs-studio://start";

let view = "ideas", tag = "", q = "", openId = "";
let mac = null;     // the hub's /api/state when this page is served by the hub on the Mac
let store = null;   // GitHubStore once logged in
let data = null;    // ideas.json
let sealed = null;  // login.json

const st = PageState("home", {
  view: [() => view, (v) => (view = v === "tools" ? "tools" : "ideas"), "ideas"],
  tag: [() => tag, (v) => (tag = v), ""],
  q: [() => q, (v) => (q = v), ""],
  idea: [() => openId, (v) => (openId = v), ""],
});

// ------------------------------------------------------------------ small things
function toast(msg, kind = "") {
  const t = $("#toast");
  t.textContent = msg;
  t.className = `toast ${kind}`;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.add("hidden"), kind === "error" ? 8000 : 3000);
}
const linkify = (s) => esc(s).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
const isUrl = (s) => /^https?:\/\/\S+$/i.test(String(s).trim());
const normTag = (s) => String(s).trim().toLowerCase().replace(/[^a-z0-9à-ù]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);

document.addEventListener("click", (e) => {
  const c = e.target.closest("[data-close]");
  if (c) c.closest("dialog").close();
  const h = e.target.closest("[data-help]");
  if (h) { e.preventDefault(); help(h.dataset.help); }
});
// click on the dark area around a dialog closes it
for (const d of document.querySelectorAll("dialog")) d.addEventListener("click", (e) => { if (e.target === d) d.close(); });

// ------------------------------------------------------------------ the "?" popups
const CMD = "cd ~/io/git/robotlabs/robotlabs-genai-studio && npm start";
const HELP = {
  where: ["What works where", `
    <p><b>Everywhere</b> (this page online, also on the phone): <b>Ideas</b>, the RunPod console, the ideas repo on GitHub.</p>
    <p><b>On the Mac only</b> (grey when you are online): Create, videoedit, Control panel. They run on the Mac and drive
    the PC or the pod, so a public page can't reach them.</p>
    <p>To use them, on the Mac click <b>npm start</b> on a grey card: it opens
    <a href="http://localhost:4240/?view=tools">localhost:4240</a>, this same page with the tools live.</p>`],
  local: ["Open the local page", `
    <ol><li>On the Mac, click <b>npm start</b> (on any grey card). The first time the browser asks to open
    "robotlabs studio": allow it, and tick "always".</li>
    <li>A tab opens on <a href="http://localhost:4240/?view=tools">localhost:4240</a>: this page with Start / Open on every tool.
    Nothing else starts by itself: each tool starts when you press its button.</li>
    <li>To turn it all off (the Mac keeps it on until it restarts): in Terminal
    <code>cd ~/io/git/robotlabs/robotlabs-genai-studio && npm stop</code>. If Create still has renders queued it asks first.</li></ol>
    <p class="dim">Nothing happens? The Mac app that answers the click is missing: in Terminal
    <code>cd ~/io/git/robotlabs/robotlabs-genai-studio && npm run home:mac</code>, once. Or the old way: <code>${CMD}</code></p>
    <p class="dim">On the phone or another computer it can't work: the tools live on the Mac.</p>`],
  login: ["How the login works", `
    <p>Username and password unlock a GitHub key that is stored <b>encrypted</b> in this page. The key can only read and
    write the private repo <b>robotlabs/ideas</b>.</p>
    <p>This browser remembers it until <b>Log out</b>.</p>
    <p>New password, or the key expired: on the Mac <code>npm run home:login</code> (it asks for a key, a username and a password, then republishes the page).</p>`],
  ideas: ["Ideas", `
    <ul><li><b>+ New idea</b>: title, text, link, screenshots (button, paste or drop), tags.</li>
    <li><b>Paste</b> a screenshot or a link anywhere on this tab: a new idea starts with it.</li>
    <li>Tap a tag to filter; new tags are added in the editor.</li>
    <li>Saved in the private repo <b>robotlabs/ideas</b>: one commit per save, nothing is lost. Claude reads them there.</li></ul>`],
  create: ["Create", `
    <p>Images, video and 3D with ComfyUI, on the <b>home PC</b> (free) or on a <b>RunPod pod</b> (paid by the hour).
    Projects, Library of prompts that worked, Project files, Storyboard and LoRA training are all inside.</p>
    <ul><li><b>PC</b>: the PC must be on (ComfyUI starts by itself there).</li>
    <li><b>RunPod</b>: a pod must be running and its URL set in the Control panel.</li></ul>`],
  videoedit: ["videoedit", `<p>For finished clips: join them without re-encoding, upscale (SeedVR2), add music, send them to DaVinci Resolve.</p>`],
  panel: ["Control panel", `<p>The old hub: PC status (GPU, VRAM, temperatures), Free memory, the pod URL, RustDesk, load/save
    pCloud projects, every doc of the repo.</p>`],
  runpod: ["RunPod", `
    <p>A rented GPU (L40S, 48 GB) for what the 12 GB of the PC can't do. You pay by the hour: stop the pod when done.</p>
    <p><b>Today</b>: start the pod in the RunPod console, run the commands in its terminal, paste its URL in the Control panel,
    then Create → Open · RunPod.</p>`],
};
function help(id) {
  const [title, html] = HELP[id] || ["?", ""];
  $("#hTitle").textContent = title;
  $("#hBody").innerHTML = html;
  $("#dlgHelp").showModal();
}

// ------------------------------------------------------------------ views
function showView() {
  for (const b of document.querySelectorAll("#tabs button")) b.classList.toggle("on", b.dataset.view === view);
  $("#v-ideas").classList.toggle("hidden", view !== "ideas");
  $("#v-tools").classList.toggle("hidden", view !== "tools");
  if (view === "tools") renderTools();
  st.save();
}
$("#tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) { view = b.dataset.view; showView(); }
});

function renderWhere() {
  const w = $("#where");
  w.textContent = mac ? "● On the Mac" : LOCAL ? "Local" : "Online";
  w.className = "pill" + (mac ? " mac" : "");
}

// ------------------------------------------------------------------ login
async function startIdeas() {
  const token = localStorage.getItem(KEY);
  if (token) {
    store = new GitHubStore({ token, repo: REPO, api: API });
    return loadIdeas();
  }
  showLogin();
}

async function showLogin(msg = "") {
  $("#ideas").classList.add("hidden");
  $("#loading").classList.add("hidden");
  $("#login").classList.remove("hidden");
  $("#lErr").textContent = msg;
  $("#lErr").classList.toggle("hidden", !msg);
  try {
    const r = await fetch("login.json", { cache: "no-store" });
    sealed = r.ok ? await r.json() : null;
  } catch { sealed = null; }
  $("#noLogin").classList.toggle("hidden", !!sealed);
  for (const el of document.querySelectorAll("#loginForm input, #loginForm button")) el.disabled = !sealed;
  if (sealed && !matchMedia("(max-width: 640px)").matches) $("#lUser").focus();
}

$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#lGo");
  btn.disabled = true;
  btn.textContent = "Checking…";
  $("#lErr").classList.add("hidden");
  try {
    const token = await openLogin(sealed, $("#lUser").value, $("#lPass").value);
    const s = new GitHubStore({ token, repo: REPO, api: API });
    await s.check();
    localStorage.setItem(KEY, token);
    store = s;
    $("#lPass").value = "";
    $("#login").classList.add("hidden");
    await loadIdeas();
  } catch (err) {
    const msg = err.message === "wrong" ? "Wrong username or password."
      : err instanceof AuthError ? "The GitHub key inside the login expired or was revoked. On the Mac: npm run home:login"
      : `Can't reach GitHub: ${err.message}`;
    $("#lErr").textContent = msg;
    $("#lErr").classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Log in";
  }
});

$("#logout").addEventListener("click", () => {
  localStorage.removeItem(KEY);
  store = null;
  data = null;
  showLogin();
});

function authFailed(err) {
  if (!(err instanceof AuthError)) return false;
  localStorage.removeItem(KEY);
  store = null;
  showLogin("The GitHub key stopped working (expired or revoked). Log in again; if it still fails, on the Mac: npm run home:login");
  return true;
}

// ------------------------------------------------------------------ ideas list
async function loadIdeas() {
  $("#loading").classList.remove("hidden");
  try {
    ({ data } = await store.load());
    $("#login").classList.add("hidden");
    $("#ideas").classList.remove("hidden");
    renderIdeas();
    if (openId) showIdea(openId);
  } catch (err) {
    if (!authFailed(err)) toast(`Can't load the ideas: ${err.message}`, "error");
  } finally {
    $("#loading").classList.add("hidden");
  }
}

const allTags = () => [...new Set([...DEFAULT_TAGS, ...(data?.tags || [])])];

function matches(i) {
  if (tag && !(i.tags || []).includes(tag)) return false;
  if (!q) return true;
  const hay = [i.title, i.text, i.link, ...(i.tags || [])].join(" ").toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

function renderIdeas() {
  const ideas = data.ideas || [];
  const count = (t) => ideas.filter((i) => (i.tags || []).includes(t)).length;
  $("#tagbar").innerHTML =
    `<button class="chip ${tag ? "" : "on"}" data-tag="">All<span class="n">${ideas.length}</span></button>` +
    allTags().map((t) => `<button class="chip ${tag === t ? "on" : ""}" data-tag="${esc(t)}">${esc(t)}<span class="n">${count(t)}</span></button>`).join("");
  const shown = ideas.filter(matches);
  $("#list").innerHTML = shown.map((i) => `
    <button class="idea" data-id="${esc(i.id)}">
      <div class="thumb" ${i.images?.length ? `data-img="ideas/${esc(i.id)}/${esc(i.images[0])}"` : ""}>${i.images?.length ? "" : esc(host(i.link) || "no image")}</div>
      <div class="meta">
        <div class="t">${esc(i.title || "(untitled)")}</div>
        ${i.text ? `<div class="x">${esc(i.text)}</div>` : ""}
        ${i.tags?.length ? `<div class="tg">${i.tags.map((t) => `<span>${esc(t)}</span>`).join("")}</div>` : ""}
      </div>
    </button>`).join("");
  $("#empty").classList.toggle("hidden", shown.length > 0);
  $("#empty").innerHTML = ideas.length
    ? "Nothing matches."
    : "No ideas yet. <b>+ New idea</b>, or paste a screenshot or a link here.";
  $("#count").textContent = `${ideas.length} idea${ideas.length === 1 ? "" : "s"}`;
  lazyThumbs();
  st.save();
}

$("#tagbar").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tag]");
  if (b) { tag = b.dataset.tag; renderIdeas(); }
});
$("#q").addEventListener("input", () => { q = $("#q").value.trim(); renderIdeas(); });
$("#list").addEventListener("click", (e) => {
  const b = e.target.closest(".idea");
  if (b) showIdea(b.dataset.id);
});

// The repo is private: images come through the API with the key, as blobs.
const imgCache = new Map();
function imageUrl(path) {
  if (!imgCache.has(path)) imgCache.set(path, store.image(path).then((b) => URL.createObjectURL(b)).catch((e) => { imgCache.delete(path); throw e; }));
  return imgCache.get(path);
}
const io = "IntersectionObserver" in window ? new IntersectionObserver((entries) => {
  for (const en of entries) if (en.isIntersecting) { io.unobserve(en.target); fillThumb(en.target); }
}, { rootMargin: "300px" }) : null;
function fillThumb(el) {
  imageUrl(el.dataset.img).then((u) => { el.style.backgroundImage = `url("${u}")`; }).catch(() => { el.textContent = "image not loaded"; });
}
function lazyThumbs() {
  for (const el of document.querySelectorAll(".thumb[data-img]")) io ? io.observe(el) : fillThumb(el);
}

// ------------------------------------------------------------------ one idea
function showIdea(id) {
  const i = data?.ideas.find((x) => x.id === id);
  if (!i) { openId = ""; st.save(); return; }
  openId = id;
  st.save();
  $("#iTitle").textContent = i.title || "(untitled)";
  $("#iTags").innerHTML = (i.tags || []).map((t) => `<span class="chip">${esc(t)}</span>`).join("");
  $("#iLink").classList.toggle("hidden", !i.link);
  $("#iLink").href = i.link || "#";
  $("#iLink").textContent = i.link ? `↗ ${i.link}` : "";
  $("#iText").innerHTML = linkify(i.text || "");
  $("#iImgs").innerHTML = (i.images || []).map((f) => `<img data-path="ideas/${esc(i.id)}/${esc(f)}" alt="${esc(f)}" />`).join("");
  for (const img of $("#iImgs").querySelectorAll("img")) imageUrl(img.dataset.path).then((u) => (img.src = u)).catch(() => (img.alt = "image not loaded"));
  $("#iDate").textContent = `created ${i.created}${i.updated && i.updated !== i.created ? ` · edited ${i.updated}` : ""}`;
  $("#iEdit").onclick = () => { $("#dlgIdea").close(); openEditor(i); };
  $("#iDel").onclick = () => deleteIdea(i);
  if (!$("#dlgIdea").open) $("#dlgIdea").showModal();
}
$("#dlgIdea").addEventListener("close", () => { openId = ""; st.save(); });
document.addEventListener("click", (e) => {
  const img = e.target.closest(".imgs img[src]");
  if (!img || img.closest(".edit")) return;
  $("#vImg").src = img.src;
  $("#dlgImg").showModal();
});
$("#dlgImg").addEventListener("click", () => $("#dlgImg").close());

async function deleteIdea(i) {
  if (!confirm(`Delete "${i.title || "this idea"}"?\nIt stays in the history of the repo.`)) return;
  try {
    ({ data } = await store.deleteIdea(i.id));
    $("#dlgIdea").close();
    renderIdeas();
    toast("Deleted");
  } catch (err) {
    if (!authFailed(err)) toast(`Not deleted: ${err.message}`, "error");
  }
}

// ------------------------------------------------------------------ editor
let ed = null; // { id, keep: [names], add: [{ blob, url, ext }], tags: Set, extraTags: [] }

function openEditor(idea = null, prefill = {}) {
  ed = { id: idea?.id || "", keep: [...(idea?.images || [])], add: [], tags: new Set(idea?.tags || (tag ? [tag] : [])), extraTags: [] };
  $("#eHead").textContent = idea ? "Edit idea" : "New idea";
  $("#eTitle").value = idea?.title || "";
  $("#eLink").value = idea?.link || "";
  $("#eText").value = idea?.text || "";
  if (prefill.text) {
    if (isUrl(prefill.text)) $("#eLink").value = prefill.text.trim();
    else $("#eText").value = prefill.text;
  }
  $("#eErr").classList.add("hidden");
  $("#eStatus").textContent = "";
  $("#eNewTag").value = "";
  renderEditImgs();
  renderEditTags();
  $("#dlgEdit").showModal();
  if (prefill.files?.length) addImages(prefill.files);
  if (!matchMedia("(max-width: 640px)").matches) $("#eTitle").focus();
}
$("#newIdea").addEventListener("click", () => openEditor());

function renderEditImgs() {
  const kept = ed.keep.map((f) => `<div class="im"><img data-path="ideas/${esc(ed.id)}/${esc(f)}" alt="${esc(f)}" /><button type="button" data-rm-keep="${esc(f)}">✕</button></div>`);
  const added = ed.add.map((a, n) => `<div class="im"><img src="${a.url}" alt="new" /><button type="button" data-rm-add="${n}">✕</button></div>`);
  $("#eImgs").innerHTML = [...kept, ...added].join("");
  for (const img of $("#eImgs").querySelectorAll("img[data-path]")) imageUrl(img.dataset.path).then((u) => (img.src = u)).catch(() => {});
}
$("#eImgs").addEventListener("click", (e) => {
  const k = e.target.closest("[data-rm-keep]");
  const a = e.target.closest("[data-rm-add]");
  if (k) ed.keep = ed.keep.filter((f) => f !== k.dataset.rmKeep);
  if (a) { const [x] = ed.add.splice(+a.dataset.rmAdd, 1); URL.revokeObjectURL(x.url); }
  if (k || a) renderEditImgs();
});

function renderEditTags() {
  const tags = [...new Set([...allTags(), ...ed.extraTags, ...ed.tags])];
  $("#eTags").innerHTML = tags.map((t) => `<button type="button" class="chip ${ed.tags.has(t) ? "on" : ""}" data-etag="${esc(t)}">${esc(t)}</button>`).join("");
}
$("#eTags").addEventListener("click", (e) => {
  const b = e.target.closest("[data-etag]");
  if (!b) return;
  const t = b.dataset.etag;
  ed.tags.has(t) ? ed.tags.delete(t) : ed.tags.add(t);
  renderEditTags();
});
function addTagFromInput() {
  const t = normTag($("#eNewTag").value);
  if (!t) return;
  if (!ed.extraTags.includes(t)) ed.extraTags.push(t);
  ed.tags.add(t);
  $("#eNewTag").value = "";
  renderEditTags();
}
$("#eAddTag").addEventListener("click", addTagFromInput);
$("#eNewTag").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addTagFromInput(); } });

// Screenshots are shrunk in the browser before they go to GitHub: long side ≤ 1600 px, WebP (JPEG where WebP can't be made).
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const toBlob = (type, qy) => new Promise((r) => c.toBlob(r, type, qy));
  let blob = await toBlob("image/webp", 0.86);
  if (!blob || blob.type !== "image/webp") blob = await toBlob("image/jpeg", 0.88);
  return { blob, ext: blob.type === "image/webp" ? "webp" : "jpg" };
}
async function addImages(files) {
  const imgs = [...files].filter((f) => f.type?.startsWith("image/"));
  if (!imgs.length) return;
  $("#eStatus").textContent = "Preparing image…";
  for (const f of imgs) {
    try {
      const { blob, ext } = await shrink(f);
      ed.add.push({ blob, ext, url: URL.createObjectURL(blob) });
    } catch (err) {
      toast(`Image not added: ${err.message}`, "error");
    }
  }
  $("#eStatus").textContent = "";
  renderEditImgs();
}
$("#eFile").addEventListener("change", (e) => { addImages(e.target.files); e.target.value = ""; });
const drop = $("#eDrop");
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); addImages(e.dataTransfer.files); });

// Paste: inside the editor an image is added; on the Ideas tab a screenshot or a link starts a new idea.
document.addEventListener("paste", (e) => {
  if (!store || !data) return;
  const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
  if ($("#dlgEdit").open) {
    if (files.length) { e.preventDefault(); addImages(files); }
    return;
  }
  if (view !== "ideas" || document.querySelector("dialog[open]") || e.target.closest?.("input, textarea")) return;
  const text = (e.clipboardData?.getData("text/plain") || "").trim();
  if (!files.length && !text) return;
  e.preventDefault();
  openEditor(null, { files, text });
});

$("#editForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  let title = $("#eTitle").value.trim();
  const link = $("#eLink").value.trim();
  const text = $("#eText").value.trim();
  if (!title && !link && !text && !ed.keep.length && !ed.add.length) {
    $("#eErr").textContent = "Write something, add a link or a screenshot.";
    $("#eErr").classList.remove("hidden");
    return;
  }
  if (!title) title = host(link) || text.split("\n")[0].slice(0, 60) || `Screenshot ${new Date().toLocaleDateString("en-GB")}`;
  const btn = $("#eSave");
  btn.disabled = true;
  $("#eErr").classList.add("hidden");
  $("#eStatus").textContent = ed.add.length ? `Saving (${ed.add.length} image${ed.add.length > 1 ? "s" : ""})…` : "Saving…";
  try {
    const newImages = [];
    for (const a of ed.add) newImages.push({ bytes: new Uint8Array(await a.blob.arrayBuffer()), ext: a.ext });
    const res = await store.saveIdea({ id: ed.id, title, link, text, tags: [...ed.tags], images: ed.keep }, newImages);
    data = res.data;
    for (const a of ed.add) URL.revokeObjectURL(a.url);
    $("#dlgEdit").close();
    renderIdeas();
    toast("Saved ✓");
  } catch (err) {
    if (authFailed(err)) { $("#dlgEdit").close(); return; }
    $("#eErr").textContent = `Not saved: ${err.message}`;
    $("#eErr").classList.remove("hidden");
  } finally {
    btn.disabled = false;
    $("#eStatus").textContent = "";
  }
});

// ------------------------------------------------------------------ tools
// app = id of the app in the hub (apps/hub/config.json); port = where it normally listens on the Mac.
const TOOLS = [
  {
    id: "create", hero: true, name: "Create", help: "create",
    what: "Images, video, 3D and audio on the home PC or on RunPod. Projects, Library, Storyboard, LoRA training: all inside.",
    opens: [{ label: "PC", app: "comfy-local", port: 4242 }, { label: "RunPod", app: "comfy-runpod", port: 4243 }],
    kinds: [["Image", "?tab=image"], ["Video", "?tab=video"], ["3D", "?tab=3d"], ["Audio", "?tab=audio"]],
    subs: [["Library", "library.html"], ["Project files", "project.html"], ["Storyboard", "storyboard.html"], ["Characters", "characters.html"], ["Guide", "guide.html"]],
  },
  { id: "videoedit", name: "videoedit", help: "videoedit", what: "Finished video: join clips, upscale, music, DaVinci.", opens: [{ label: "", app: "comfy-video", port: 4244 }] },
  { id: "panel", name: "Control panel", help: "panel", what: "PC status, free VRAM, pod URL, pCloud projects, every doc.", panel: true },
  { id: "runpod", name: "RunPod", help: "runpod", what: "Rent a GPU (L40S, 48 GB) when the PC isn't enough.", web: [["RunPod console ↗", "https://www.runpod.io/console/pods"]] },
];
const starting = new Set();

function appState(id) { return mac?.apps?.find((a) => a.id === id) || null; }

function toolHtml(t) {
  const macOnly = !!(t.opens || t.panel);
  const off = macOnly && !mac;
  const badge = macOnly ? `<span class="badge mac">Mac only</span>` : `<span class="badge any">works anywhere</span>`;
  let acts = "", status = "", subs = "";
  if (t.opens) {
    acts = t.opens.map((o) => {
      const s = appState(o.app);
      const label = t.name + (o.label ? ` · ${o.label}` : "");
      if (off) return `<span class="button">${esc(o.label ? `Open · ${o.label}` : "Open")}</span>`;
      if (s?.running) return `<a class="button primary" href="${esc(s.url)}" target="_blank">Open${o.label ? ` · ${esc(o.label)}` : ""} ↗</a>`;
      const busy = starting.has(o.app);
      return `<button data-start="${o.app}" data-label="${esc(label)}" ${busy ? "disabled" : ""}>${busy ? "Starting…" : `Start${o.label ? ` · ${esc(o.label)}` : ""}`}</button>`;
    }).join("");
    if (mac) {
      status = t.opens.map((o) => {
        const s = appState(o.app);
        return `<span class="status"><span class="dot ${s?.running ? "on" : ""}"></span>${esc(o.label || t.name)} ${s?.running ? `running :${s.port}` : "stopped"}</span>`;
      }).join(" ");
    }
  }
  if (t.subs) {
    const s = appState("comfy-local");
    const base = s?.running ? s.url : "";
    const links = (list) => `<div class="subs">${list.map(([n, p]) => (base
      ? `<a href="${esc(base)}/${p}" target="_blank">${esc(n)}</a>`
      : `<a class="dim" title="Start Create · PC first">${esc(n)}</a>`)).join("")}</div>`;
    subs = (t.kinds ? links(t.kinds) : "") + links(t.subs);
  }
  if (t.panel) acts = off ? `<span class="button">Open</span>` : `<a class="button primary" href="/panel/" target="_blank">Open ↗</a>`;
  if (t.web) acts += t.web.map(([n, u]) => `<a class="button" href="${u}" target="_blank" rel="noopener">${esc(n)}</a>`).join("");
  // on a Mac "npm start" is the button that starts everything; elsewhere it stays grey and does nothing
  const cmd = ON_MAC
    ? `<a class="cmd" href="${LAUNCH}" data-launch title="Start the tools on this Mac">▶ npm start</a>`
    : `<code>npm start</code>`;
  const howto = off
    ? `<div class="howto ${ON_MAC ? "" : "far"}">On the Mac: ${cmd}<button class="q" data-help="local" aria-label="How to open it on the Mac">?</button></div>`
    : "";
  return `
    <article class="tool ${t.hero ? "hero" : ""} ${off ? "off" : ""}">
      <div class="h"><h3>${esc(t.name)}</h3>${badge}<button class="q" data-help="${t.help}" aria-label="What is ${esc(t.name)}">?</button></div>
      <p class="what">${esc(t.what)}</p>
      ${status ? `<div class="acts">${status}</div>` : ""}
      <div class="acts">${acts}</div>
      ${subs}
      ${howto}
    </article>`;
}

function renderTools() {
  const intro = mac
    ? `<p class="tools-intro">You're on the Mac: every tool works from here. <button class="q" data-help="where">?</button></p>`
    : `<p class="tools-intro">Grey = runs on the Mac only. <button class="q" data-help="where">?</button></p>`;
  $("#tools").innerHTML = intro + `<div class="tools">${TOOLS.map(toolHtml).join("")}</div>`;
}

$("#tools").addEventListener("click", async (e) => {
  if (e.target.closest("[data-launch]")) {
    // the link itself goes to the Mac app; say what to expect
    toast("Starting on this Mac: a tab opens on localhost:4240 in a few seconds. Nothing? Press ? next to it.");
    return;
  }
  const b = e.target.closest("[data-start]");
  if (!b || !mac) return;
  const id = b.dataset.start;
  starting.add(id);
  renderTools();
  try {
    const r = await fetch(`/api/apps/${id}/start`, { method: "POST", headers: { "Content-Type": "application/json", "X-AI-PC-Tools": "1" }, body: "{}" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    toast(`${b.dataset.label} is running`);
  } catch (err) {
    // the hub gives up after 25 s, but create can take longer (it probes the PC and recovers renders first): look again
    await refreshMac();
    if (appState(id)?.running) toast(`${b.dataset.label} is running`);
    else toast(`${b.dataset.label} didn't start: ${err.message.split("\n")[0]} (log: Control panel)`, "error");
  } finally {
    starting.delete(id);
    await refreshMac();
  }
});

async function refreshMac() {
  if (!LOCAL) return;
  try {
    const r = await fetch("/api/state", { cache: "no-store" });
    mac = r.ok ? await r.json() : null;
  } catch { mac = null; }
  renderWhere();
  if (view === "tools") renderTools();
}

// ------------------------------------------------------------------ start
st.restore();
$("#q").value = q;
renderWhere();
showView();
await refreshMac();
if (LOCAL) setInterval(() => { if (view === "tools" && !document.hidden && !starting.size) refreshMac(); }, 5000);
startIdeas();
