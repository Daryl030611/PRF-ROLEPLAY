import { getDatabase } from "@netlify/database";
import { randomUUID, randomBytes, scrypt as scryptCallback, timingSafeEqual, createHmac } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);
const db = () => getDatabase();
async function getRecord(key) {
  const rows = await db().sql`SELECT payload FROM prf_records WHERE record_key = ${key} LIMIT 1`;
  return rows[0]?.payload ?? null;
}
async function putRecord(key, value) {
  const recordType = String(key).split("/")[0];
  await db().sql`INSERT INTO prf_records (record_key, record_type, payload, created_at)
    VALUES (${key}, ${recordType}, ${JSON.stringify(value)}::jsonb, NOW())
    ON CONFLICT (record_key) DO UPDATE SET record_type = EXCLUDED.record_type, payload = EXCLUDED.payload, created_at = NOW()`;
}
async function listRecords(prefix) {
  const rows = await db().sql`SELECT payload FROM prf_records WHERE record_key LIKE ${prefix + "%"} ORDER BY created_at DESC`;
  return rows.map(row => row.payload);
}
const store = () => ({ get: getRecord, setJSON: putRecord });
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
const cookie = (value, maxAge = 60 * 60 * 12) => `prf_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${process.env.URL ? "; Secure" : ""}`;
const readBody = async req => { try { return await req.json(); } catch { return {}; } };
const clean = (v, max = 160) => String(v ?? "").trim().slice(0, max);
const now = () => new Date().toISOString();
const keyUser = username => `users/${username.toLowerCase()}`;
const secret = () => process.env.SESSION_SECRET || "";

async function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  const derived = await scrypt(password, salt, 64);
  return { salt, hash: Buffer.from(derived).toString("hex") };
}
async function verifyPassword(password, record) {
  if (!record?.salt || !record?.hash) return false;
  const derived = Buffer.from(await scrypt(password, record.salt, 64));
  const expected = Buffer.from(record.hash, "hex");
  return expected.length === derived.length && timingSafeEqual(expected, derived);
}
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", secret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}
function verifyToken(token) {
  if (!secret() || !token?.includes(".")) return null;
  const [body, sig] = token.split(".");
  const expected = createHmac("sha256", secret()).update(body).digest();
  let actual;
  try { actual = Buffer.from(sig, "base64url"); } catch { return null; }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try { const p = JSON.parse(Buffer.from(body, "base64url").toString()); return p.exp > Date.now() ? p : null; } catch { return null; }
}
function getSession(req) {
  const raw = req.headers.get("cookie") || "";
  const token = raw.split(";").map(x => x.trim()).find(x => x.startsWith("prf_session="))?.slice("prf_session=".length);
  return verifyToken(token);
}
async function auth(req, roles = []) {
  const session = getSession(req);
  if (!session) return { error: json({ error: "Faça login novamente." }, 401) };
  const user = await getRecord(keyUser(session.username));
  if (!user || user.disabled) return { error: json({ error: "Conta indisponível." }, 401) };
  if (roles.length && !roles.includes(user.role)) return { error: json({ error: "Acesso não autorizado." }, 403) };
  return { user };
}
async function ensureDirector() {
  const username = clean(process.env.DIRECTOR_USERNAME || "Kqtkxku", 40);
  const password = process.env.DIRECTOR_PASSWORD;
  if (!password) return;
  const s = store();
  const existing = await getRecord(keyUser(username));
  if (!existing) {
    const credentials = await hashPassword(password);
    await s.setJSON(keyUser(username), { id: randomUUID(), username, ...credentials, role: "director", name: "Diretor-Geral", age: null, gameNick: "", discord: "", avatar: "", cargo: "Diretor-Geral", admittedAt: now(), createdAt: now(), disabled: false });
  }
}
async function listPrefix(prefix) { return listRecords(prefix); }
async function saveRecord(prefix, record) { await putRecord(`${prefix}${record.id}`, record); return record; }
async function webhookUrl(type) {
  const settings = await getRecord("settings:webhooks") || {};
  const env = { passwordReset: "DISCORD_WEBHOOK_PASSWORD_RESET", promotions: "DISCORD_WEBHOOK_PROMOTIONS", warnings: "DISCORD_WEBHOOK_WARNINGS", absences: "DISCORD_WEBHOOK_ABSENCES" };
  return settings[type] || process.env[env[type]] || "";
}
async function notify(type, title, fields) {
  const url = await webhookUrl(type);
  if (!url) return { sent: false, reason: "webhook_not_configured" };
  if (!/^https:\/\/discord\.com\/api\/webhooks\//.test(url)) return { sent: false, reason: "invalid_webhook" };
  try {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ embeds: [{ title, color: 3447003, fields: fields.map(([name, value]) => ({ name, value: String(value || "—").slice(0, 1000), inline: true })), timestamp: now(), footer: { text: "PRF Roleplay • Sistema administrativo" } }] }) });
    return { sent: response.ok, status: response.status };
  } catch { return { sent: false, reason: "network_error" }; }
}
function publicUser(u) { const { salt, hash, ...safe } = u; return safe; }

export default async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { "access-control-allow-origin": "same-origin", "access-control-allow-methods": "GET,POST,DELETE,OPTIONS", "access-control-allow-headers": "content-type" } });
  if (!secret() || secret().length < 32) return json({ error: "Configure SESSION_SECRET com pelo menos 32 caracteres nas variáveis de ambiente do Netlify." }, 503);
  await ensureDirector();
  const url = new URL(req.url);
  const action = url.searchParams.get("action") || "";
  const body = req.method === "POST" ? await readBody(req) : {};
  const s = store();

  try {
    if (action === "login" && req.method === "POST") {
      const username = clean(body.username, 40); const password = String(body.password || "");
      const user = await getRecord(keyUser(username));
      if (!user || user.disabled || !(await verifyPassword(password, user))) return json({ error: "Usuário ou senha inválidos." }, 401);
      const token = sign({ username: user.username, exp: Date.now() + 12 * 60 * 60 * 1000 });
      return json({ user: publicUser(user) }, 200, { "set-cookie": cookie(token) });
    }
    if (action === "logout") return json({ ok: true }, 200, { "set-cookie": cookie("", 0) });
    if (action === "me") {
      const a = await auth(req); if (a.error) return a.error;
      return json({ user: publicUser(a.user) });
    }
    if (action === "public") {
      const [editais, agents] = await Promise.all([listPrefix("editais/"), listPrefix("users/")]);
      const hierarchy = agents.filter(u => !u.disabled && u.role === "agent").map(u => ({ id: u.id, gameNick: u.gameNick, cargo: u.cargo, role: u.role, admittedAt: u.admittedAt, groups: u.groups || [], medals: u.medals || [] }));
      return json({ editais: editais.filter(e => e.status !== "arquivado"), hierarchy });
    }
    if (action === "apply" && req.method === "POST") {
      const required = ["name", "age", "gameNick", "discord", "motivation"];
      if (required.some(k => !clean(body[k], 500))) return json({ error: "Preencha todos os campos obrigatórios." }, 400);
      const record = { id: randomUUID(), name: clean(body.name), age: clean(body.age, 3), gameNick: clean(body.gameNick), discord: clean(body.discord), motivation: clean(body.motivation, 1500), experience: clean(body.experience, 1500), availability: clean(body.availability, 500), rpAnswers: body.rpAnswers && typeof body.rpAnswers === "object" ? body.rpAnswers : {}, status: "pendente", createdAt: now() };
      await saveRecord("applications/", record);
      return json({ ok: true, id: record.id });
    }
    if (action === "password-reset" && req.method === "POST") {
      const identifier = clean(body.identifier, 100);
      if (!identifier) return json({ error: "Informe seu nick no jogo ou Discord." }, 400);
      const request = { id: randomUUID(), identifier, status: "pendente", createdAt: now() };
      await saveRecord("password-resets/", request);
      await notify("passwordReset", "Solicitação de recuperação de senha", [["Identificador informado", identifier], ["Protocolo", request.id], ["Data", request.createdAt]]);
      return json({ ok: true, message: "Solicitação registrada. A administração verificará sua conta." });
    }
    if (action === "my-password" && req.method === "POST") {
      const a = await auth(req); if (a.error) return a.error;
      if (String(body.newPassword || "").length < 8) return json({ error: "A nova senha deve ter pelo menos 8 caracteres." }, 400);
      if (!(await verifyPassword(String(body.currentPassword || ""), a.user))) return json({ error: "Senha atual incorreta." }, 400);
      const credentials = await hashPassword(String(body.newPassword));
      await s.setJSON(keyUser(a.user.username), { ...a.user, ...credentials, updatedAt: now() });
      return json({ ok: true });
    }
    if (action === "request" && req.method === "POST") {
      const a = await auth(req); if (a.error) return a.error;
      const type = clean(body.type, 60); const description = clean(body.description, 2000);
      if (!type || !description) return json({ error: "Informe o tipo e a descrição." }, 400);
      const record = { id: randomUUID(), userId: a.user.id, username: a.user.username, gameNick: a.user.gameNick, cargo: a.user.cargo, type, description, date: clean(body.date, 30), status: "pendente", createdAt: now() };
      await saveRecord("requests/", record);
      if (type.toLowerCase().includes("falta")) await notify("absences", "Nova falta justificada", [["Agente", record.gameNick || record.username], ["Cargo", record.cargo], ["Data", record.date], ["Justificativa", description], ["Situação", "Pendente"]]);
      return json({ ok: true, id: record.id });
    }
    if (action === "my-profile") {
      const a = await auth(req); if (a.error) return a.error;
      const [warnings, promotions, requests] = await Promise.all([listPrefix("warnings/"), listPrefix("promotions/"), listPrefix("requests/")]);
      return json({ user: publicUser(a.user), warnings: warnings.filter(x => x.userId === a.user.id), promotions: promotions.filter(x => x.userId === a.user.id), requests: requests.filter(x => x.userId === a.user.id) });
    }
    if (action === "admin-data") {
      const a = await auth(req, ["director", "rh"]); if (a.error) return a.error;
      const [users, applications, requests, warnings, promotions, editais, resets] = await Promise.all([listPrefix("users/"), listPrefix("applications/"), listPrefix("requests/"), listPrefix("warnings/"), listPrefix("promotions/"), listPrefix("editais/"), listPrefix("password-resets/")]);
      return json({ users: users.map(publicUser), applications, requests, warnings, promotions, editais, resets: resets.map(({id,identifier,status,createdAt})=>({id,identifier,status,createdAt})), webhookStatus: { passwordReset: !!(await webhookUrl("passwordReset")), promotions: !!(await webhookUrl("promotions")), warnings: !!(await webhookUrl("warnings")), absences: !!(await webhookUrl("absences")) } });
    }
    if (action === "create-agent" && req.method === "POST") {
      const a = await auth(req, ["director", "rh"]); if (a.error) return a.error;
      const username = clean(body.username, 40); const password = String(body.password || "");
      if (!/^[a-zA-Z0-9_.-]{3,40}$/.test(username) || password.length < 8) return json({ error: "Usuário inválido ou senha com menos de 8 caracteres." }, 400);
      if (await getRecord(keyUser(username))) return json({ error: "Esse usuário já existe." }, 409);
      const credentials = await hashPassword(password);
      const user = { id: randomUUID(), username, ...credentials, role: body.role === "rh" && a.user.role === "director" ? "rh" : "agent", name: clean(body.name), age: clean(body.age, 3), gameNick: clean(body.gameNick), discord: clean(body.discord), cargo: clean(body.cargo || "👮・Aluno"), avatar: clean(body.avatar, 350000), admittedAt: clean(body.admittedAt, 30) || now().slice(0,10), groups: [], medals: [], disabled: false, createdAt: now() };
      await s.setJSON(keyUser(username), user);
      return json({ ok: true, user: publicUser(user) });
    }
    if (action === "update-agent" && req.method === "POST") {
      const a = await auth(req, ["director", "rh"]); if (a.error) return a.error;
      const username = clean(body.username, 40); const user = await s.get(keyUser(username), { type: "json" });
      if (!user) return json({ error: "Agente não encontrado." }, 404);
      if (a.user.role !== "director" && user.role !== "agent") return json({ error: "Somente o Diretor-Geral pode editar contas administrativas." }, 403);
      const updated = { ...user, name: clean(body.name ?? user.name), age: clean(body.age ?? user.age, 3), gameNick: clean(body.gameNick ?? user.gameNick), discord: clean(body.discord ?? user.discord), cargo: clean(body.cargo ?? user.cargo), groups: Array.isArray(body.groups) ? body.groups.map(x=>clean(x,80)).slice(0,10) : user.groups || [], medals: Array.isArray(body.medals) ? body.medals.map(x=>clean(x,80)).slice(0,20) : user.medals || [], disabled: typeof body.disabled === "boolean" ? body.disabled : user.disabled, updatedAt: now() };
      await s.setJSON(keyUser(username), updated);
      if (updated.cargo !== user.cargo) {
        const promo = { id: randomUUID(), userId: user.id, username, gameNick: updated.gameNick, oldCargo: user.cargo, newCargo: updated.cargo, reason: clean(body.reason || "Alteração administrativa"), admin: a.user.username, createdAt: now() };
        await saveRecord("promotions/", promo);
        await notify("promotions", "Promoção / alteração de cargo", [["Agente", updated.gameNick || username], ["Cargo anterior", user.cargo], ["Novo cargo", updated.cargo], ["Responsável", a.user.username], ["Justificativa", promo.reason]]);
      }
      return json({ ok: true, user: publicUser(updated) });
    }
    if (action === "reset-agent-password" && req.method === "POST") {
      const a = await auth(req, ["director", "rh"]); if (a.error) return a.error;
      const username = clean(body.username, 40); const user = await s.get(keyUser(username), { type: "json" });
      if (!user || (a.user.role !== "director" && user.role !== "agent")) return json({ error: "Conta não encontrada ou sem permissão." }, 404);
      const newPassword = String(body.newPassword || ""); if (newPassword.length < 8) return json({ error: "A senha precisa ter pelo menos 8 caracteres." }, 400);
      const credentials = await hashPassword(newPassword); await s.setJSON(keyUser(username), { ...user, ...credentials, updatedAt: now() });
      if (body.requestId) { const reset = await getRecord(`password-resets/${clean(body.requestId,80)}`); if (reset) await s.setJSON(`password-resets/${reset.id}`, { ...reset, status: "concluido", resolvedBy: a.user.username, resolvedAt: now() }); }
      return json({ ok: true });
    }
    if (action === "decision" && req.method === "POST") {
      const a = await auth(req, ["director", "rh"]); if (a.error) return a.error;
      const id = clean(body.id, 80); const status = body.status === "aprovado" ? "aprovado" : "reprovado";
      const app = await getRecord(`applications/${id}`); if (!app) return json({ error: "Candidatura não encontrada." }, 404);
      const updated = { ...app, status, score: Math.max(0, Math.min(10, Number(body.score) || 0)), note: clean(body.note, 1000), reviewedBy: a.user.username, reviewedAt: now() };
      await s.setJSON(`applications/${id}`, updated);
      return json({ ok: true });
    }
    if (action === "publish-edital" && req.method === "POST") {
      const a = await auth(req, ["director", "rh"]); if (a.error) return a.error;
      if (!clean(body.title) || !clean(body.content)) return json({ error: "Título e conteúdo são obrigatórios." }, 400);
      const record = { id: randomUUID(), title: clean(body.title), category: clean(body.category, 80), content: clean(body.content, 5000), deadline: clean(body.deadline, 30), status: "aberto", createdAt: now(), author: a.user.username };
      await saveRecord("editais/", record); return json({ ok: true, edital: record });
    }
    if (action === "update-edital" && req.method === "POST") {
      const a = await auth(req, ["director", "rh"]); if (a.error) return a.error;
      const id = clean(body.id, 80); const edital = await getRecord(`editais/${id}`); if (!edital) return json({ error: "Edital não encontrado." }, 404);
      const updated = { ...edital, title: clean(body.title ?? edital.title), category: clean(body.category ?? edital.category, 80), content: clean(body.content ?? edital.content, 5000), deadline: clean(body.deadline ?? edital.deadline, 30), updatedAt: now(), updatedBy: a.user.username };
      await s.setJSON(`editais/${id}`, updated); return json({ ok: true });
    }
    if (action === "delete-edital" && req.method === "POST") {
      const a = await auth(req, ["director", "rh"]); if (a.error) return a.error;
      const id = clean(body.id, 80); const edital = await getRecord(`editais/${id}`); if (!edital) return json({ error: "Edital não encontrado." }, 404);
      await s.setJSON(`editais/${id}`, { ...edital, status: "arquivado", archivedAt: now(), archivedBy: a.user.username }); return json({ ok: true });
    }
    if (action === "warning" && req.method === "POST") {
      const a = await auth(req, ["director", "rh"]); if (a.error) return a.error;
      const username = clean(body.username, 40); const user = await s.get(keyUser(username), { type: "json" }); if (!user) return json({ error: "Agente não encontrado." }, 404);
      const record = { id: randomUUID(), userId: user.id, username, gameNick: user.gameNick, cargo: user.cargo, reason: clean(body.reason, 1500), admin: a.user.username, createdAt: now() };
      if (!record.reason) return json({ error: "Informe o motivo." }, 400);
      await saveRecord("warnings/", record); await notify("warnings", "Advertência aplicada", [["Agente", user.gameNick || username], ["Cargo", user.cargo], ["Motivo", record.reason], ["Responsável", a.user.username]]); return json({ ok: true });
    }
    if (action === "review-request" && req.method === "POST") {
      const a = await auth(req, ["director", "rh"]); if (a.error) return a.error;
      const id = clean(body.id, 80); const item = await getRecord(`requests/${id}`); if (!item) return json({ error: "Solicitação não encontrada." }, 404);
      await s.setJSON(`requests/${id}`, { ...item, status: body.status === "aprovada" ? "aprovada" : "reprovada", reviewedBy: a.user.username, reviewedAt: now(), reviewNote: clean(body.note, 1000) }); return json({ ok: true });
    }
    if (action === "webhooks" && req.method === "POST") {
      const a = await auth(req, ["director"]); if (a.error) return a.error;
      const allowed = ["passwordReset", "promotions", "warnings", "absences"]; const current = await getRecord("settings:webhooks") || {};
      for (const k of allowed) if (typeof body[k] === "string") { const value = body[k].trim(); if (value && !/^https:\/\/discord\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(value)) return json({ error: `URL inválida para ${k}.` }, 400); current[k] = value; }
      await s.setJSON("settings:webhooks", current); return json({ ok: true });
    }
    return json({ error: "Ação não encontrada." }, 404);
  } catch (error) {
    console.error("PRF API error:", error);
    return json({ error: "Erro interno. Tente novamente ou consulte os logs das Functions." }, 500);
  }
};
