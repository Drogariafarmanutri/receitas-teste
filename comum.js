// Funções comuns do app (celular) e do painel (gestor) — Conferência de Receitas · Farmanutri
"use strict";
const CFG = window.RECEITAS_CONFIG || {};
const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, {
  auth: { persistSession: true, storageKey: "receitas-teste-auth" }
});
const BUCKET = "receitas";

const $ = (s, el = document) => el.querySelector(s);
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dataBR = (d) => d ? new Date(String(d).length <= 10 ? d + "T12:00:00" : d).toLocaleDateString("pt-BR") : "";
const horaBR = (d) => d ? new Date(d).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "";
const TIPOS = { "1": "Receita branca (2 vias)", "2": "Notificação B (azul)", "3": "Notificação especial", "4": "Notificação A (amarela)", "5": "Receita de antimicrobiano (2 vias)" };

async function entrar(codigo, senha) {
  const email = `${String(codigo).trim()}@${CFG.EMAIL_DOMINIO}`;
  const { error } = await sb.auth.signInWithPassword({ email, password: senha });
  if (error) throw new Error("Código ou senha inválidos.");
}
async function sair() { await sb.auth.signOut(); location.reload(); }

async function usuarioAtual() {
  const { data: s } = await sb.auth.getSession();
  if (!s.session) return null;
  const { data, error } = await sb.rpc("receita_usuario_atual");
  if (error) throw error;
  const u = Array.isArray(data) ? data[0] : data;
  if (!u || !u.codigo) return null;
  u.gestor = ["admin", "supervisor"].includes(u.perfil);
  return u;
}

async function listar(de, ate) {
  const { data, error } = await sb.rpc("receita_painel_usuario", { p_de: de || null, p_ate: ate || null });
  if (error) throw error;
  return data || [];
}
async function detalhe(chave) {
  const { data, error } = await sb.rpc("receita_detalhe", { p_chave: chave });
  if (error) throw error;
  return data;
}
async function editar(chave, args) {
  const { error } = await sb.rpc("receita_editar", { p_chave: chave, p_status: null, p_situacao: null, p_obs: null, p_motivo: null, ...args });
  if (error) throw error;
}
async function reanalisar(chave) {
  const { error } = await sb.rpc("receita_reanalisar", { p_chave: chave });
  if (error) throw error;
}
async function linkFoto(caminho) {
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(caminho, 600);
  if (error) return null;
  return data.signedUrl;
}

// ---- foto: reduz, confere qualidade e envia
function carregarImagem(arquivo) {
  return new Promise((ok, falha) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => falha(new Error("Não foi possível abrir a foto."));
    img.src = URL.createObjectURL(arquivo);
  });
}
async function prepararFoto(arquivo) {
  const img = await carregarImagem(arquivo);
  const max = 1800, escala = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * escala); c.height = Math.round(img.height * escala);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  // qualidade: brilho médio e nitidez (variação do laplaciano) numa cópia pequena
  const p = document.createElement("canvas"), w = 320, h = Math.round(320 * c.height / c.width);
  p.width = w; p.height = h;
  const ctx = p.getContext("2d"); ctx.drawImage(c, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
  let soma = 0;
  for (let i = 0; i < w * h; i++) { g[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]; soma += g[i]; }
  const brilho = soma / (w * h);
  let n = 0, m = 0, m2 = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, l = g[i - w] + g[i + w] + g[i - 1] + g[i + 1] - 4 * g[i];
    n++; m += l; m2 += l * l;
  }
  const nitidez = m2 / n - (m / n) ** 2;
  const avisos = [];
  if (brilho < 70) avisos.push("A foto ficou escura.");
  if (brilho > 248) avisos.push("A foto ficou muito clara (reflexo?).");
  if (nitidez < 60) avisos.push("A foto parece tremida ou fora de foco.");
  if (Math.min(c.width, c.height) < 700) avisos.push("A foto ficou pequena: chegue mais perto da receita.");
  const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.85));
  return { blob, avisos, url: URL.createObjectURL(blob) };
}
async function enviarFoto(chave, lado, blob) {
  const pasta = chave.replace(":", "_");
  const caminho = `${pasta}/${lado}-${new Date().toISOString().replace(/[:.]/g, "-")}.jpg`;
  const up = await sb.storage.from(BUCKET).upload(caminho, blob, { contentType: "image/jpeg", upsert: false });
  if (up.error) throw new Error("Falha ao enviar a foto: " + up.error.message);
  const { error } = await sb.rpc("receita_registrar_foto", { p_chave: chave, p_lado: lado, p_caminho: caminho });
  if (error) throw error;
}

function corStatus(s) {
  return { "CORRETO": "ok", "INCORRETO": "bad", "VERIFICAR": "ver", "SEM FOTO": "foto", "EM ANALISE": "ana" }[s] || "foto";
}
function rotuloStatus(s) { return s === "EM ANALISE" ? "EM ANÁLISE" : s; }
