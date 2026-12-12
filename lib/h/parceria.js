// POST { estudo, nome, empresa?, email, whatsapp, tipo, oferta } -> registra um pedido de acesso por parceria.
// A Cota Capital avalia no painel de vendas e, se aprovar, libera os estudos como convidado.
const { ESTUDOS, vendavel, rpc, emailValido, json, falha, avisar } = require('../_lib');

const TIPOS = {
  incorporadora: 'Incorporadora ou construtora',
  dono_area_corretor: 'Dono de área ou corretor',
  imobiliaria: 'Imobiliária',
  fundo_investidor: 'Fundo ou investidor',
  outro: 'Outro',
};

module.exports = async (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { erro: 'Use POST' });
  try {
    const b = req.body || {};
    const estudo = String(b.estudo || '');
    const nome = String(b.nome || '').trim();
    const empresa = String(b.empresa || '').trim();
    const email = String(b.email || '').trim().toLowerCase();
    const whatsapp = String(b.whatsapp || '').trim();
    const tipo = String(b.tipo || '');
    const oferta = String(b.oferta || '').trim();
    if (!vendavel(estudo)) return json(res, 400, { erro: 'Estudo inválido.' });
    if (nome.length < 2) return json(res, 400, { erro: 'Informe seu nome.' });
    if (!emailValido(email)) return json(res, 400, { erro: 'Informe um e-mail válido.' });
    if (whatsapp.replace(/\D/g, '').length < 10) return json(res, 400, { erro: 'Informe um WhatsApp com DDD.' });
    if (!TIPOS[tipo]) return json(res, 400, { erro: 'Escolha o tipo de parceria.' });
    if (oferta.length < 10) return json(res, 400, { erro: 'Conte em uma ou duas frases o que você propõe.' });
    await rpc('cci_parceria_criar', { p_estudo: estudo, p_nome: nome, p_empresa: empresa, p_email: email, p_whatsapp: whatsapp, p_tipo: tipo, p_oferta: oferta.slice(0, 1200) });
    await avisar(`Pedido de parceria: ${empresa || nome} (${TIPOS[tipo]})`, [
      ['Estudo de origem', ESTUDOS[estudo]], ['Nome', nome], ['Empresa', empresa || '—'], ['Tipo', TIPOS[tipo]],
      ['E-mail', email], ['WhatsApp', whatsapp], ['Proposta', oferta],
      ['Data', new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })],
    ]);
    return json(res, 200, { ok: true });
  } catch (err) { return falha(res, err); }
};
module.exports.TIPOS = TIPOS;
