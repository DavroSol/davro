// Builder: an agent writes or edits a single-file web page from a prompt. Runs on Cloudflare Workers AI.
import { AGENT } from "./agents.js";

export const MODELS = [
  { id: "qwen-coder", label: "Qwen 2.5 Coder 32B", upstream: "@cf/qwen/qwen2.5-coder-32b-instruct" },
  { id: "llama-70b", label: "Llama 3.3 70B", upstream: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" },
];

const SYSTEM = (agent) => `You are the DAVRO ${agent.name} agent working inside the DAVRO builder.
You write complete, production quality single-file web pages: one HTML document with inline <style> and <script>, no build step, no external JS frameworks (Google Fonts are allowed).
Rules: semantic HTML, responsive from 360 px to 1440 px, accessible (labels, alt text, focus states, contrast), real copy instead of lorem ipsum.
Answer with the full HTML document only, starting with <!DOCTYPE html>. No explanations, no markdown fences.

Your specialist instructions:
${agent.body.slice(0, 5000)}`;

export function extractHtml(t) {
  let s = String(t || "");
  const f = s.match(/```(?:html)?\s*([\s\S]*?)```/i);
  if (f) s = f[1];
  const i = s.search(/<!DOCTYPE html|<html/i);
  if (i > 0) s = s.slice(i);
  const e = s.lastIndexOf("</html>");
  if (e > 0) s = s.slice(0, e + 7);
  return s.trim();
}

export async function build(env, { prompt, agent = "ui-ux", html = "", model = "qwen-coder" }) {
  const a = AGENT[agent] || AGENT["ui-ux"];
  const p = String(prompt || "").trim().slice(0, 2000);
  if (p.length < 4) throw new Error("describe what to build");
  const cur = String(html || "").slice(0, 40000);
  const user = cur ? `Here is the current page:\n\n${cur}\n\nApply this change and return the full updated document:\n${p}` : `Build this page:\n${p}`;
  const order = [MODELS.find((m) => m.id === model) || MODELS[0], ...MODELS.filter((m) => m.id !== model)];
  let last;
  for (const m of order) {
    try {
      const r = await env.AI.run(m.upstream, { messages: [{ role: "system", content: SYSTEM(a) }, { role: "user", content: user }], max_tokens: 6000, temperature: 0.4 });
      const out = extractHtml(r?.response ?? r?.choices?.[0]?.message?.content ?? "");
      if (out.length > 200 && /<html|<body|<div/i.test(out)) return { html: out, model: m.label, agent: a.id };
      last = new Error("the model returned an empty page");
    } catch (e) { last = e; }
  }
  throw new Error("builder unavailable right now: " + String(last?.message || last).slice(0, 120));
}
