// Page audit: fetches a public URL and scores accessibility, structure, SEO basics and weight. Runs on the Worker.

const W = { critical: 12, high: 7, medium: 4, low: 2 };

export function normUrl(u) {
  let s = String(u || "").trim();
  if (!s) throw new Error("enter a URL");
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  const url = new URL(s);
  const h = url.hostname;
  if (!h.includes(".") || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.endsWith(".local") || h.endsWith(".internal")) throw new Error("only public websites can be audited");
  return url.toString();
}

export async function audit(target) {
  const url = normUrl(target);
  const t0 = Date.now();
  let r;
  try { r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (compatible; DAVRO-audit/1.0; +https://davro.xyz)", accept: "text/html,*/*" }, redirect: "follow", signal: AbortSignal.timeout(10000) }); }
  catch (e) { throw new Error("could not reach " + new URL(url).hostname); }
  const ms = Date.now() - t0;
  const ct = r.headers.get("content-type") || "";
  if (!r.ok) throw new Error(`the page answered ${r.status}`);
  if (!ct.includes("html")) throw new Error("this URL is not an HTML page");
  const buf = await r.arrayBuffer();
  const bytes = buf.byteLength;
  const html = new TextDecoder().decode(buf.slice(0, 2_000_000));

  const s = { lang: null, title: "", inTitle: false, viewport: null, description: null, og: 0, canonical: false, favicon: false, charset: false,
    imgs: 0, imgNoAlt: [], imgNoSize: 0, imgLazy: 0, inputs: [], labelsFor: new Set(), labelWraps: 0, buttons: 0, btnEmpty: 0, inBtn: null,
    links: 0, linkEmpty: 0, inLink: null, headings: [], h1: 0, scripts: 0, blockingScripts: 0, styles: 0, inlineStyles: 0, iframes: 0, iframeNoTitle: 0, tabindexPos: 0, autoplay: 0 };
  const hText = { cur: null };

  const rw = new HTMLRewriter()
    .on("html", { element(e) { s.lang = e.getAttribute("lang"); } })
    .on("title", { element() { s.inTitle = true; }, text(t) { if (s.inTitle) s.title += t.text; if (t.lastInTextNode) s.inTitle = false; } })
    .on("meta", { element(e) {
      const n = (e.getAttribute("name") || "").toLowerCase(), p = (e.getAttribute("property") || "").toLowerCase();
      if (n === "viewport") s.viewport = e.getAttribute("content") || "";
      if (n === "description") s.description = e.getAttribute("content") || "";
      if (p.startsWith("og:")) s.og++;
      if (e.getAttribute("charset")) s.charset = true;
    } })
    .on("link", { element(e) { const rel = (e.getAttribute("rel") || "").toLowerCase(); if (rel.includes("canonical")) s.canonical = true; if (rel.includes("icon")) s.favicon = true; if (rel.includes("stylesheet")) s.styles++; } })
    .on("img", { element(e) {
      s.imgs++;
      if (e.getAttribute("alt") === null && (e.getAttribute("role") || "") !== "presentation" && e.getAttribute("aria-hidden") !== "true") s.imgNoAlt.push((e.getAttribute("src") || "").slice(0, 80));
      if (!e.getAttribute("width") || !e.getAttribute("height")) s.imgNoSize++;
      if (e.getAttribute("loading") === "lazy") s.imgLazy++;
    } })
    .on("input, select, textarea", { element(e) {
      const type = (e.getAttribute("type") || "").toLowerCase();
      if (["hidden", "submit", "button", "reset", "image"].includes(type)) return;
      s.inputs.push({ id: e.getAttribute("id"), named: !!(e.getAttribute("aria-label") || e.getAttribute("aria-labelledby") || e.getAttribute("title")), wrapped: s.labelDepth > 0 });
    } })
    .on("label", { element(e) { const f = e.getAttribute("for"); if (f) s.labelsFor.add(f); s.labelDepth = (s.labelDepth || 0) + 1; e.onEndTag(() => { s.labelDepth--; }); } })
    .on("button", { element(e) {
      s.buttons++;
      const b = { named: !!(e.getAttribute("aria-label") || e.getAttribute("aria-labelledby") || e.getAttribute("title")), txt: "" };
      s.inBtn = b;
      e.onEndTag(() => { if (!b.named && !b.txt.trim()) s.btnEmpty++; s.inBtn = null; });
    }, text(t) { if (s.inBtn) s.inBtn.txt += t.text; } })
    .on("a[href]", { element(e) {
      s.links++;
      const l = { named: !!(e.getAttribute("aria-label") || e.getAttribute("title")), txt: "" };
      s.inLink = l;
      e.onEndTag(() => { if (!l.named && !l.txt.trim() && !l.img) s.linkEmpty++; s.inLink = null; });
    }, text(t) { if (s.inLink) s.inLink.txt += t.text; } })
    .on("a[href] img[alt]", { element(e) { if (s.inLink && (e.getAttribute("alt") || "").trim()) s.inLink.img = true; } })
    .on("h1, h2, h3, h4, h5, h6", { element(e) { const lv = +e.tagName[1]; s.headings.push(lv); if (lv === 1) s.h1++; } })
    .on("script", { element(e) {
      s.scripts++;
      if (e.getAttribute("src") && !e.hasAttribute("async") && !e.hasAttribute("defer") && (e.getAttribute("type") || "") !== "module") s.blockingScripts++;
    } })
    .on("[style]", { element() { s.inlineStyles++; } })
    .on("iframe", { element(e) { s.iframes++; if (!e.getAttribute("title")) s.iframeNoTitle++; } })
    .on("[tabindex]", { element(e) { if (+e.getAttribute("tabindex") > 0) s.tabindexPos++; } })
    .on("video[autoplay], audio[autoplay]", { element(e) { if (!e.hasAttribute("muted")) s.autoplay++; } });
  await rw.transform(new Response(html)).text();

  const issues = [];
  const add = (sev, cat, msg, fix) => issues.push({ sev, cat, msg, fix });
  if (!url.startsWith("https://") && !r.url.startsWith("https://")) add("high", "Security", "The page is not served over HTTPS.", "Serve the site over HTTPS and redirect HTTP to it.");
  if (!s.lang) add("high", "Accessibility", "No lang attribute on <html>.", 'Add <html lang="en"> (or the page language) so screen readers pronounce it correctly.');
  if (!s.title.trim()) add("high", "SEO", "The page has no <title>.", "Add a short, unique <title> describing the page.");
  if (s.viewport === null) add("critical", "Responsive", "No viewport meta tag: the page will not scale on phones.", 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.');
  else if (/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?\b/i.test(s.viewport)) add("high", "Accessibility", "Zoom is disabled in the viewport tag.", "Remove user-scalable=no and maximum-scale=1 so people can zoom.");
  if (s.imgNoAlt.length) add(s.imgNoAlt.length > 3 ? "critical" : "high", "Accessibility", `${s.imgNoAlt.length} image(s) without alt text.`, 'Give every meaningful image an alt describing it, and alt="" to decorative ones.');
  const unlabeled = s.inputs.filter((i) => !i.named && !i.wrapped && !(i.id && s.labelsFor.has(i.id))).length;
  if (unlabeled) add("high", "Accessibility", `${unlabeled} form field(s) without a label.`, "Add a <label for> or aria-label to every field.");
  if (s.btnEmpty) add("high", "Accessibility", `${s.btnEmpty} button(s) with no accessible name.`, "Add visible text or aria-label to icon-only buttons.");
  if (s.linkEmpty) add("medium", "Accessibility", `${s.linkEmpty} link(s) with no text.`, "Give each link readable text or an aria-label.");
  if (s.h1 === 0) add("medium", "Structure", "No <h1> on the page.", "Add exactly one <h1> stating what the page is.");
  if (s.h1 > 1) add("low", "Structure", `${s.h1} <h1> elements.`, "Keep one <h1> and turn the others into <h2>.");
  let skips = 0; for (let i = 1; i < s.headings.length; i++) if (s.headings[i] - s.headings[i - 1] > 1) skips++;
  if (skips) add("medium", "Structure", `Heading levels skip ${skips} time(s) (for example h2 to h4).`, "Keep headings in order so the outline makes sense.");
  if (s.iframeNoTitle) add("medium", "Accessibility", `${s.iframeNoTitle} iframe(s) without title.`, "Add a title describing each iframe.");
  if (s.tabindexPos) add("medium", "Accessibility", `${s.tabindexPos} element(s) with a positive tabindex.`, "Use tabindex 0 or -1 only; positive values break keyboard order.");
  if (s.autoplay) add("medium", "Accessibility", "Media autoplays with sound.", "Mute autoplaying media or let the user start it.");
  if (s.description === null) add("low", "SEO", "No meta description.", "Add a 120-160 character meta description.");
  if (s.og < 2) add("low", "SEO", "Missing Open Graph tags: links will preview poorly on X and Discord.", "Add og:title, og:description and og:image.");
  if (!s.favicon) add("low", "Polish", "No favicon declared.", 'Add <link rel="icon" href="/favicon.png">.');
  if (s.imgNoSize > 2) add("medium", "Performance", `${s.imgNoSize} image(s) without width and height: layout shifts while loading.`, "Set width and height (or aspect-ratio) on images.");
  if (s.imgs > 6 && s.imgLazy === 0) add("low", "Performance", "No image is lazy-loaded.", 'Add loading="lazy" to images below the fold.');
  if (s.blockingScripts) add("medium", "Performance", `${s.blockingScripts} render-blocking script(s).`, "Add defer or async to scripts, or load them as modules.");
  if (bytes > 600_000) add(bytes > 1_500_000 ? "high" : "medium", "Performance", `HTML document is ${(bytes / 1024).toFixed(0)} KB.`, "Move inline data and scripts out of the HTML, compress, and paginate long lists.");
  if (ms > 1500) add("medium", "Performance", `Server answered in ${ms} ms.`, "Cache the page at the edge and reduce server work before the first byte.");
  if (s.inlineStyles > 40) add("low", "Maintainability", `${s.inlineStyles} inline style attributes.`, "Move repeated inline styles into classes and design tokens.");

  let score = 100; for (const i of issues) score -= W[i.sev];
  score = Math.max(0, Math.min(100, score));
  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  issues.sort((a, b) => order[a.sev] - order[b.sev]);
  return {
    url: r.url || url, score, ms, bytes,
    stats: { images: s.imgs, imagesWithoutAlt: s.imgNoAlt.length, fields: s.inputs.length, buttons: s.buttons, links: s.links, headings: s.headings.length, scripts: s.scripts, stylesheets: s.styles, title: s.title.trim().slice(0, 120) },
    issues,
  };
}

export const auditText = (a) => [
  `Audit of ${a.url}`, `Score: ${a.score}/100  (server ${a.ms} ms, HTML ${(a.bytes / 1024).toFixed(0)} KB)`,
  `Found: ${a.stats.images} images, ${a.stats.fields} fields, ${a.stats.buttons} buttons, ${a.stats.links} links, ${a.stats.headings} headings, ${a.stats.scripts} scripts`,
  a.issues.length ? "Issues:" : "No issues found by the static checks.",
  ...a.issues.map((i) => `- [${i.sev}] ${i.cat}: ${i.msg} Fix: ${i.fix}`),
].join("\n");
