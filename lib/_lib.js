// Utilidades compartilhadas pelas funções do Diário Imobiliário (arquivos com _ não viram rota).
const crypto = require('crypto');

const SUPABASE_URL = 'https://rgavgdkgtyolttnervgv.supabase.co';
const SUPABASE_ANON = 'sb_publishable_Jd2XsVl_f8fZgZ4z7A7Nzg_3ItqCgg9';
const SITE = process.env.SITE_URL || 'https://estudos.cotacapitalinvestimentos.com.br';
const PRECO = 9.9;
const PRODUTO = 'Diário Imobiliário Litoral Catarinense';

function env(name) {
  const v = process.env[name];
  if (!v) { const e = new Error(`Variável de ambiente ${name} não configurada`); e.status = 503; throw e; }
  return v;
}

async function rpc(fn, args) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${SUPABASE_ANON}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ chave: env('CCI_SUB_KEY'), ...args }),
  });
  const t = await r.text();
  if (!r.ok) { const e = new Error(`Supabase ${fn}: ${r.status} ${t.slice(0, 200)}`); e.status = 502; throw e; }
  return t ? JSON.parse(t) : null;
}

async function mp(method, path, body) {
  const r = await fetch(`https://api.mercadopago.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${env('MP_ACCESS_TOKEN')}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  let j = null; try { j = t ? JSON.parse(t) : null; } catch (_) {}
  if (!r.ok) { const e = new Error(`Mercado Pago ${path}: ${r.status} ${(j && (j.message || j.error)) || t.slice(0, 200)}`); e.status = 502; e.mp = j; throw e; }
  return j;
}

// Busca a assinatura no Mercado Pago e grava o status no banco (fonte da verdade é sempre a API do MP).
async function sincronizar(preapprovalId) {
  const p = await mp('GET', `/preapproval/${encodeURIComponent(preapprovalId)}`);
  const email = p.external_reference || p.payer_email || '';
  const out = await rpc('cci_sub_status', {
    p_preapproval: String(p.id), p_email: email, p_payer: p.payer_id ? String(p.payer_id) : null, p_status: p.status,
  });
  return { status: p.status, email, ...out };
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
function emailValido(e) { return typeof e === 'string' && e.length <= 200 && EMAIL_RE.test(e.trim()); }

// Regiões do Boletim (o assinante escolhe quais recebe; cada uma vira uma edição diária).
const REGIOES = {
  'litoral-sc': 'Litoral de Santa Catarina',
  'litoral-norte-rs': 'Litoral Norte Gaúcho',
  'gramado-canela': 'Gramado e Canela (Serra)',
  'porto-alegre-rm': 'Porto Alegre e Região Metropolitana',
};
// Mantém só os slugs conhecidos; sem nenhum válido, assume Litoral SC (comportamento atual).
function regioesLimpas(arr) {
  const out = Array.isArray(arr) ? [...new Set(arr.map(x => String(x).trim().toLowerCase()).filter(x => REGIOES[x]))] : [];
  return out.length ? out : ['litoral-sc'];
}

function iguais(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function json(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

function falha(res, err) {
  console.error(err);
  json(res, err.status || 500, { erro: err.status === 503 ? err.message : 'Não foi possível concluir agora. Tente novamente em instantes.' });
}

// ---------- Estudos (compra avulsa) ----------
const ESTUDOS = {
  'litoral-sc': 'Itajaí a Porto Belo',
  'gramado-canela': 'Gramado e Canela',
  'camboriu': 'Camboriú',
  'picarras-penha-barra-velha': 'Penha a Barra Velha',
  'logistica-itajai-itapoa': 'Logística: Itajaí a Itapoá',
  'amostra-sc-serra': 'Amostra · Litoral SC e Serra',
};
// Estudo amostra: liberado só por convite no admin, nunca vendido nem oferecido como amostra grátis.
const AMOSTRA_GERAL = 'amostra-sc-serra';
const vendavel = slug => !!ESTUDOS[slug] && slug !== AMOSTRA_GERAL;
const PRECO_ESTUDO = 199.9, PRECO_RENOVACAO = 59.9, DIAS_ACESSO = 30;
const PIX = { chave: '51 99298-7668', whatsapp: '5551992987668' };

function chaveDerivada(info) {
  return Buffer.from(crypto.hkdfSync('sha256', env('CCI_SUB_KEY'), 'cci-estudos-v1', info, 32));
}
// Sessão do comprador: cookie assinado só com o e-mail; o acesso é conferido no banco a cada abertura.
function assinarSessao(email) {
  const p = Buffer.from(JSON.stringify({ e: email, t: Date.now() })).toString('base64url');
  return p + '.' + crypto.createHmac('sha256', chaveDerivada('sessao')).update(p).digest('base64url');
}
function lerSessao(req) {
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)cci_acc=([^;]+)/);
  if (!m) return null;
  const [p, sig] = m[1].split('.');
  if (!p || !sig) return null;
  const calc = crypto.createHmac('sha256', chaveDerivada('sessao')).update(p).digest('base64url');
  if (!iguais(calc, sig)) return null;
  try { return JSON.parse(Buffer.from(p, 'base64url').toString()).e; } catch (_) { return null; }
}
// Cookie de quem pediu a amostra grátis (assinado, guarda só o e-mail).
function assinarLead(email) {
  const p = Buffer.from(JSON.stringify({ e: email, t: Date.now() })).toString('base64url');
  return p + '.' + crypto.createHmac('sha256', chaveDerivada('lead')).update(p).digest('base64url');
}
function lerLead(req) {
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)cci_lead=([^;]+)/);
  if (!m) return null;
  const [p, sig] = m[1].split('.');
  if (!p || !sig) return null;
  const calc = crypto.createHmac('sha256', chaveDerivada('lead')).update(p).digest('base64url');
  if (!iguais(calc, sig)) return null;
  try { return JSON.parse(Buffer.from(p, 'base64url').toString()).e; } catch (_) { return null; }
}
// Link pessoal de acesso (sem código): assinado com e-mail + estudo. O acesso continua conferido no banco a cada abertura.
function linkAcesso(email, estudo) {
  const p = Buffer.from(JSON.stringify({ e: email, s: estudo })).toString('base64url');
  return `${SITE}/acesso/${estudo}?k=${p}.${crypto.createHmac('sha256', chaveDerivada('convite')).update(p).digest('base64url').slice(0, 24)}`;
}
function lerConvite(k, estudo) {
  const [p, sig] = String(k || '').split('.');
  if (!p || !sig) return null;
  const calc = crypto.createHmac('sha256', chaveDerivada('convite')).update(p).digest('base64url').slice(0, 24);
  if (!iguais(calc, sig)) return null;
  try { const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.s === estudo && emailValido(o.e) ? o.e : null; } catch (_) { return null; }
}
function cookieSessao(valor, maxAge) {
  return `cci_acc=${valor}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

// Aviso por e-mail (Resend). Sem RESEND_API_KEY configurada, não envia e não quebra nada.
async function avisar(assunto, linhas) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return false;
  const para = process.env.AVISO_EMAIL || 'cotacapitalinvestimentos@gmail.com';
  const de = process.env.RESEND_FROM || 'Cota Capital Intelligence <onboarding@resend.dev>';
  const esc = v => String(v == null ? '' : v).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const html = '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111">' +
    linhas.map(([k, v]) => `<p style="margin:0 0 8px"><b>${esc(k)}:</b> ${esc(v)}</p>`).join('') +
    '<p style="margin:16px 0 0;color:#666;font-size:13px">Aviso automático do site estudos.cotacapitalinvestimentos.com.br</p></div>';
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: de, to: [para], subject: assunto, html,
        text: linhas.map(([k, v]) => `${k}: ${v}`).join('\n') }),
    });
    if (!r.ok) console.error('Resend', r.status, (await r.text()).slice(0, 200));
    return r.ok;
  } catch (e) { console.error('Resend', e); return false; }
}

module.exports = { avisar, SITE, PRECO, PRODUTO, env, rpc, mp, sincronizar, emailValido, iguais, json, falha, crypto, REGIOES, regioesLimpas,
  ESTUDOS, AMOSTRA_GERAL, vendavel, linkAcesso, lerConvite, PRECO_ESTUDO, PRECO_RENOVACAO, DIAS_ACESSO, PIX, chaveDerivada, assinarSessao, lerSessao, cookieSessao, assinarLead, lerLead };
