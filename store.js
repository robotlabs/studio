// The ideas live in a private GitHub repo (robotlabs/ideas). This module reads and writes it straight from the
// browser with the GitHub REST API (CORS is open on api.github.com): no server of ours in between.
//
//   ideas.json            the source of truth: { version, tags: [...], ideas: [{ id, title, text, link, tags, images,
//                         created, updated }] }
//   ideas/<id>/idea.md    a readable copy of the idea, rewritten at every save
//   ideas/<id>/<n>.webp   its screenshots
//
// Every change is ONE commit made with the Git Data API (blobs → tree → commit → move the branch), so a save with three
// screenshots is atomic. If another device saved in the meantime the branch move fails (not a fast-forward): we read
// again, re-apply the same change and retry.
//
// Works in the browser and in Node 22 (test/store.test.js runs it against the real repo on a scratch branch).

export class AuthError extends Error {}

const enc = new TextEncoder();

function b64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function slugify(s) {
  return String(s || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, 40).replace(/-+$/, "") || "idea";
}

export function newId(title, now = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  const d = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return `${d}-${slugify(title)}`;
}

export function ideaMarkdown(idea) {
  const lines = [`# ${idea.title || "(untitled)"}`, ""];
  if (idea.tags?.length) lines.push(`- tags: ${idea.tags.join(", ")}`);
  if (idea.link) lines.push(`- link: ${idea.link}`);
  lines.push(`- created: ${idea.created}${idea.updated && idea.updated !== idea.created ? ` · updated: ${idea.updated}` : ""}`);
  lines.push("");
  if (idea.text) lines.push(idea.text.trim(), "");
  for (const img of idea.images || []) lines.push(`![${img}](${img})`);
  return lines.join("\n").trimEnd() + "\n";
}

export class GitHubStore {
  constructor({ token, repo = "robotlabs/ideas", branch = "main", api = "https://api.github.com" }) {
    Object.assign(this, { token, repo, branch, api });
  }

  async req(path, { method = "GET", body, raw = false, blob = false } = {}) {
    const r = await fetch(`${this.api}/repos/${this.repo}${path}`, {
      method,
      cache: "no-store", // the API answers with max-age=60: a stale branch head would make every save fail
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: raw || blob ? "application/vnd.github.raw+json" : "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 401) throw new AuthError("The GitHub key was refused (expired or revoked).");
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      const e = new Error(`GitHub ${method} ${path.split("?")[0]}: ${r.status} ${j.message || ""}`.trim());
      e.status = r.status;
      throw e;
    }
    if (blob) return r.blob();
    if (raw) return r.text();
    return r.status === 204 ? null : r.json();
  }

  // Can this key read the repo? (Used right after login.)
  async check() {
    const r = await this.req("");
    return { private: r.private, name: r.full_name };
  }

  async head() {
    const ref = await this.req(`/git/ref/heads/${this.branch}`);
    return ref.object.sha;
  }

  async readData(sha) {
    const text = await this.req(`/contents/ideas.json?ref=${sha}`, { raw: true });
    const data = JSON.parse(text);
    data.tags ||= [];
    data.ideas ||= [];
    return data;
  }

  // → { data, sha }
  async load() {
    const sha = await this.head();
    return { data: await this.readData(sha), sha };
  }

  // An image of the repo as a Blob (the repo is private: an <img src> to GitHub would not carry the key).
  image(path) {
    return this.req(`/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${this.branch}`, { blob: true });
  }

  async uploadBlob(bytes) {
    const r = await this.req("/git/blobs", { method: "POST", body: { content: b64(bytes), encoding: "base64" } });
    return r.sha;
  }

  // mutate(data) changes data in place and returns the files to write: [{ path, content }] (text), [{ path, sha }]
  // (an uploaded blob) or [{ path, sha: null }] (delete). Returns { data, sha } after the commit.
  async commit(message, mutate, tries = 3) {
    for (let i = 0; ; i++) {
      const head = await this.head();
      const commit = await this.req(`/git/commits/${head}`);
      const data = await this.readData(head);
      let files = mutate(data) || [];
      if (files.some((f) => f.sha === null)) {
        // deleting a path that isn't in the tree is an error for GitHub: drop those (an idea added by hand to ideas.json
        // has no idea.md, a screenshot may already be gone)
        const all = await this.req(`/git/trees/${commit.tree.sha}?recursive=1`);
        const have = new Set(all.tree.map((e) => e.path));
        files = files.filter((f) => f.sha !== null || have.has(f.path));
      }
      const tree = [
        { path: "ideas.json", mode: "100644", type: "blob", content: JSON.stringify(data, null, 2) + "\n" },
        ...files.map((f) => ("content" in f
          ? { path: f.path, mode: "100644", type: "blob", content: f.content }
          : { path: f.path, mode: "100644", type: "blob", sha: f.sha })),
      ];
      const t = await this.req("/git/trees", { method: "POST", body: { base_tree: commit.tree.sha, tree } });
      const c = await this.req("/git/commits", { method: "POST", body: { message, tree: t.sha, parents: [head] } });
      try {
        await this.req(`/git/refs/heads/${this.branch}`, { method: "PATCH", body: { sha: c.sha, force: false } });
        return { data, sha: c.sha };
      } catch (e) {
        if (e.status !== 422 || i + 1 >= tries) throw e; // 422 = someone else moved the branch: redo on top of it
      }
    }
  }

  // Create or update one idea. images: the names to keep (existing ones) + newImages [{ bytes, ext }] to add.
  async saveIdea(input, newImages = []) {
    const d = new Date(), p = (n) => String(n).padStart(2, "0"); // local time, like the id
    const now = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    const id = input.id || newId(input.title);
    const uploaded = [];
    for (const img of newImages) uploaded.push({ sha: await this.uploadBlob(img.bytes), ext: img.ext || "webp" });
    let saved;
    const res = await this.commit(`${input.id ? "Edit" : "New"} idea: ${input.title || id}`, (data) => {
      const old = data.ideas.find((x) => x.id === id);
      const keep = (input.images || []).filter((n) => old?.images?.includes(n));
      let n = Math.max(0, ...(old?.images || []).map((f) => parseInt(f, 10) || 0));
      const added = uploaded.map((u) => ({ name: `${++n}.${u.ext}`, sha: u.sha }));
      const idea = {
        id,
        title: String(input.title || "").trim(),
        text: String(input.text || "").trim(),
        link: String(input.link || "").trim(),
        tags: [...new Set(input.tags || [])],
        images: [...keep, ...added.map((a) => a.name)],
        created: old?.created || now,
        updated: now,
      };
      const removed = (old?.images || []).filter((f) => !keep.includes(f)); // before old is overwritten below
      if (old) Object.assign(old, idea); else data.ideas.unshift(idea);
      for (const t of idea.tags) if (!data.tags.includes(t)) data.tags.push(t);
      saved = idea;
      return [
        { path: `ideas/${id}/idea.md`, content: ideaMarkdown(idea) },
        ...added.map((a) => ({ path: `ideas/${id}/${a.name}`, sha: a.sha })),
        ...removed.map((f) => ({ path: `ideas/${id}/${f}`, sha: null })),
      ];
    });
    return { ...res, idea: saved };
  }

  async deleteIdea(id) {
    return this.commit(`Delete idea: ${id}`, (data) => {
      const old = data.ideas.find((x) => x.id === id);
      if (!old) return [];
      data.ideas = data.ideas.filter((x) => x.id !== id);
      return [`idea.md`, ...(old.images || [])].map((f) => ({ path: `ideas/${id}/${f}`, sha: null }));
    });
  }

  async addTag(tag) {
    return this.commit(`New tag: ${tag}`, (data) => {
      if (!data.tags.includes(tag)) data.tags.push(tag);
      return [];
    });
  }
}

export const utf8 = (s) => enc.encode(s);
