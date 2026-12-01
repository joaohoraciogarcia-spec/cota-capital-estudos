// API do disparo diário (usada pelo agente do Base44). Autenticação: Authorization: Bearer <EXPORT_TOKEN>.
//   GET  /api/assinantes                  -> e-mails ATIVOS do Diário  { total, emails, assinantes:[{email,regioes}] }
//   GET  /api/assinantes?regiao=<slug>    -> só os ATIVOS que escolheram essa região  { regiao, total, emails }
//   GET  /api/assinantes?formato=csv      -> mesma lista em CSV (aceita &regiao=<slug>)
//   GET  /api/assinantes?lista=amostras   -> pedidos de amostra ainda não atendidos { total, emails }
//   POST /api/assinantes { acao: "marcar_amostras", emails: [...] } -> marca as amostras como enviadas
// Regiões válidas: litoral-sc · litoral-norte-rs · gramado-canela · porto-alegre-rm
const { env, rpc, iguais, json, falha, emailValido, REGIOES, regioesLimpas } = require('../_lib');

module.exports = async (req, res) => {
  try {
    const auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const token = auth || String((req.query && req.query.token) || '');
    if (!iguais(token, env('EXPORT_TOKEN'))) return json(res, 401, { erro: 'Token inválido.' });
    const q = req.query || {};

    if (req.method === 'POST') {
      const b = req.body || {};
      if (b.acao !== 'marcar_amostras' || !Array.isArray(b.emails)) return json(res, 400, { erro: 'Envie { acao: "marcar_amostras", emails: [...] }.' });
      const emails = b.emails.map(e => String(e).trim().toLowerCase()).filter(emailValido).slice(0, 1000);
      const r = await rpc('cci_amostras_marcar', { p_emails: emails });
      return json(res, 200, r);
    }

    if (q.lista === 'amostras') {
      const l = await rpc('cci_amostras_pendentes', {});
      return json(res, 200, { total: l.length, emails: l.map(x => x.email), pedidos: l });
    }

    let ativos = (await rpc('cci_sub_lista', {})).filter(x => x.status === 'ativo')
      .map(x => ({ ...x, regioes: (Array.isArray(x.regioes) && x.regioes.length) ? x.regioes : ['litoral-sc'] }));

    // Filtro por região: usado pelo disparo diário para montar a edição de cada região.
    const regiao = String(q.regiao || '').trim().toLowerCase();
    if (regiao) {
      if (!REGIOES[regiao]) return json(res, 400, { erro: 'Região inválida.', regioes_validas: Object.keys(REGIOES) });
      ativos = ativos.filter(x => x.regioes.includes(regiao));
    }

    if (q.formato === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      return res.end('email,assinado_em,regioes\n' + ativos.map(x => `${x.email},${x.assinado_em || ''},${x.regioes.join('|')}`).join('\n'));
    }
    const base = { total: ativos.length, emails: ativos.map(x => x.email), cancelar_url: 'https://estudos.cotacapitalinvestimentos.com.br/diario/cancelar' };
    if (regiao) return json(res, 200, { regiao, ...base });
    return json(res, 200, { ...base, assinantes: ativos.map(x => ({ email: x.email, regioes: x.regioes })) });
  } catch (err) { return falha(res, err); }
};
