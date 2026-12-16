// Documentos das compras do cliente na tela Conversas.
// Liga a conversa à pessoa cadastrada pelo telefone (últimos 8 dígitos) e mostra
// os documentos das vendas dessa pessoa. Só leitura: anexar e excluir ficam na venda.
const digitos = v => String(v || '').replace(/\D/g, '');
const fim8 = v => { const d = digitos(v); return d.length >= 8 ? d.slice(-8) : ''; };

export function vendasDoTelefone(telefone, pessoas, vendas) {
  const alvo = fim8(telefone);
  if (!alvo) return [];
  const ids = new Set((pessoas || [])
    .filter(p => p && !p.excluidaEm && [p.telefone, p.telefone2].some(t => fim8(t) === alvo))
    .map(p => String(p.id)));
  if (!ids.size) return [];
  return (vendas || []).filter(v => v && !v.excluidaEm && ids.has(String(v.clienteId)));
}

export function rotuloVenda(venda, codigos) {
  const partes = [codigos.join(' / ') || 'Venda sem localizador'];
  const rota = [venda.origem, venda.destino].filter(Boolean).join(' → ');
  if (rota) partes.push(rota);
  return partes.join(' · ');
}

export async function startConversationDocuments({ client = globalThis.getSupabaseClient(), auth = globalThis.Auth, docs = globalThis.VendaDocumentos, root = document } = {}) {
  const alvo = root.getElementById('chat-docs'), telefoneEl = root.getElementById('chat-phone');
  if (!alvo || !telefoneEl || !docs) return null;
  const node = (tag, text, cls) => { const el = root.createElement(tag); if (text) el.textContent = text; if (cls) el.className = cls; return el; };
  const user = await auth.getUser();
  if (!user) return null;
  let pessoas = [], vendas = [], documentos = [], carregado = false, ultimo = null;

  async function carregar() {
    const { data, error } = await client.from('dados_app').select('conteudo').eq('user_id', user.id).maybeSingle();
    if (error) throw Error('Não foi possível ler as vendas.');
    const conteudo = data?.conteudo || {};
    pessoas = Array.isArray(conteudo.emissao_pessoas) ? conteudo.emissao_pessoas : [];
    vendas = Array.isArray(conteudo.emissao_vendas) ? conteudo.emissao_vendas : [];
    documentos = await docs.listarTodos();
    carregado = true;
  }

  function desenhar(telefone) {
    alvo.replaceChildren(node('h3', 'Documentos das compras'));
    if (!telefone) { alvo.append(node('p', 'Selecione uma conversa com telefone confirmado.', 'help')); return; }
    const lista = vendasDoTelefone(telefone, pessoas, vendas)
      .map(v => ({ venda: v, itens: docs.documentosDaVenda(documentos, v) }))
      .filter(x => x.itens.length);
    if (!lista.length) { alvo.append(node('p', 'Nenhum documento nas compras deste cliente. Anexe pela tela Vendas.', 'help')); return; }
    const aviso = node('p', '', 'help');
    for (const { venda, itens } of lista) {
      const bloco = node('div', '', 'record');
      bloco.append(node('strong', rotuloVenda(venda, docs.codigosDaVenda(venda))));
      for (const d of itens) {
        const linha = node('p', '');
        const botao = node('button', 'Abrir');
        botao.type = 'button';
        botao.addEventListener('click', () => docs.abrir(d).catch(e => { aviso.textContent = e.message; }));
        linha.append(node('span', `${docs.ROTULOS[d.tipo] || 'Outro'}: ${d.nome} `), botao);
        bloco.append(linha);
      }
      alvo.append(bloco);
    }
    alvo.append(aviso);
  }

  async function atualizar() {
    const texto = telefoneEl.textContent || '';
    const telefone = /^Destinatário: \+\d+$/.test(texto.trim()) ? digitos(texto) : '';
    if (telefone === ultimo && carregado) return;
    ultimo = telefone;
    try {
      if (!carregado) { alvo.replaceChildren(node('p', 'Carregando documentos…', 'help')); await carregar(); }
      desenhar(telefone);
    } catch (e) {
      alvo.replaceChildren(node('p', e.message || 'Documentos indisponíveis.', 'help'));
    }
  }

  new root.defaultView.MutationObserver(() => { void atualizar(); }).observe(telefoneEl, { childList: true, characterData: true, subtree: true });
  await atualizar();
  return { atualizar, recarregar: async () => { carregado = false; ultimo = null; await atualizar(); } };
}

if (typeof document !== 'undefined' && typeof globalThis.getSupabaseClient === 'function' && globalThis.VendaDocumentos) {
  startConversationDocuments().catch(() => {});
}
