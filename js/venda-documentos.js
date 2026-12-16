// ============================================
// Documentos das vendas
// ============================================
// Cartão de embarque, comprovante de pagamento, voucher e outros arquivos
// guardados na pasta privada "venda-documentos" do Supabase.
// Cada documento fica registrado em public.venda_documentos, ligado à venda
// (venda_id) e/ou ao localizador. Os que o Claude manda chegam só com o
// localizador e aparecem na venda que tiver o mesmo código.
(function(root) {
    'use strict';

    const BUCKET = 'venda-documentos';
    const TABELA = 'venda_documentos';
    const LIMITE = 10 * 1024 * 1024;
    const TIPOS_ARQUIVO = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
    const ROTULOS = { cartao: 'Cartão de embarque', comprovante: 'Comprovante de pagamento', voucher: 'Voucher', outro: 'Outro' };

    function normalizarCodigo(valor) {
        return String(valor || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    }

    // "LA9574297OCLM / HOWEVW" -> ["LA9574297OCLM", "HOWEVW"]
    function codigosDoTexto(texto) {
        return String(texto || '')
            .split(/[\/,;+|\s]+/)
            .map(normalizarCodigo)
            .filter(codigo => codigo.length >= 5);
    }

    function codigosDaVenda(venda) {
        if (!venda) return [];
        const codigos = [];
        if (Array.isArray(venda.localizadores)) codigos.push(...venda.localizadores);
        else if (venda.localizador) codigos.push(venda.localizador);
        if (venda.localizadorVolta) codigos.push(venda.localizadorVolta);
        if (venda.numeroCompra) codigos.push(venda.numeroCompra);
        if (Array.isArray(venda.passageiros)) venda.passageiros.forEach(p => { if (p && p.localizador) codigos.push(p.localizador); });
        return [...new Set(codigos.map(normalizarCodigo).filter(c => c.length >= 5))];
    }

    function pertenceAVenda(documento, venda) {
        if (!documento || !venda) return false;
        if (documento.venda_id && String(documento.venda_id) === String(venda.id)) return true;
        if (documento.venda_id) return false;
        const daVenda = new Set(codigosDaVenda(venda));
        return codigosDoTexto(documento.localizador).some(codigo => daVenda.has(codigo));
    }

    // Documentos ativos da venda (os da lixeira ficam de fora).
    function documentosDaVenda(documentos, venda) {
        return (documentos || [])
            .filter(doc => !doc.excluido_em && pertenceAVenda(doc, venda))
            .sort((a, b) => String(b.criado_em || '').localeCompare(String(a.criado_em || '')));
    }

    // Documentos da venda que estão na lixeira (podem ser restaurados).
    function lixeiraDaVenda(documentos, venda) {
        return (documentos || [])
            .filter(doc => doc.excluido_em && pertenceAVenda(doc, venda))
            .sort((a, b) => String(b.excluido_em || '').localeCompare(String(a.excluido_em || '')));
    }

    function validarArquivo(arquivo) {
        if (!arquivo) return 'Escolha um arquivo.';
        if (!TIPOS_ARQUIVO.includes(arquivo.type)) return 'Formato não aceito. Use PDF ou imagem (JPG, PNG, WEBP ou HEIC).';
        if (!arquivo.size) return 'O arquivo está vazio.';
        if (arquivo.size > LIMITE) return 'O arquivo passa de 10 MB.';
        return '';
    }

    function nomeSeguro(nome) {
        return String(nome || 'arquivo').normalize('NFD').replace(/[̀-ͯ]/g, '')
            .replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').slice(0, 80) || 'arquivo';
    }

    function tamanhoLegivel(bytes) {
        const n = Number(bytes) || 0;
        if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB';
        return Math.max(1, Math.round(n / 1024)) + ' KB';
    }

    function dataLegivel(valor) {
        try {
            return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(valor));
        } catch (_) { return ''; }
    }

    function cliente() {
        const c = typeof root.getSupabaseClient === 'function' ? root.getSupabaseClient() : null;
        if (!c) throw new Error('Sem conexão com a nuvem. Recarregue a página.');
        return c;
    }

    async function usuarioId() {
        const id = root.Auth && typeof root.Auth.getUserId === 'function' ? await root.Auth.getUserId() : null;
        if (!id) throw new Error('Entre no sistema para ver os documentos.');
        return id;
    }

    async function listarTodos() {
        const uid = await usuarioId();
        const linhas = [];
        for (let inicio = 0; ; inicio += 500) {
            const { data, error } = await cliente().from(TABELA)
                .select('id,venda_id,localizador,tipo,nome,mime,tamanho,caminho,origem,criado_em,excluido_em')
                .eq('user_id', uid).order('criado_em', { ascending: false }).range(inicio, inicio + 499);
            if (error) throw new Error('Não foi possível carregar os documentos.');
            linhas.push(...(data || []));
            if (!data || data.length < 500) return linhas;
        }
    }

    async function enviar(venda, arquivo, tipo) {
        const erro = validarArquivo(arquivo);
        if (erro) throw new Error(erro);
        if (!venda || !venda.id) throw new Error('Salve a venda antes de anexar documentos.');
        const uid = await usuarioId();
        const id = (root.crypto && root.crypto.randomUUID) ? root.crypto.randomUUID() : String(Date.now());
        const caminho = `${uid}/${normalizarCodigo(venda.id) || 'venda'}/${id}-${nomeSeguro(arquivo.name)}`;
        const up = await cliente().storage.from(BUCKET).upload(caminho, arquivo, { contentType: arquivo.type, upsert: false });
        if (up.error) throw new Error('Não foi possível enviar o arquivo. Tente de novo.');
        const { data, error } = await cliente().from(TABELA).insert({
            user_id: uid,
            venda_id: String(venda.id),
            localizador: codigosDaVenda(venda).join(' / ') || null,
            tipo: ROTULOS[tipo] ? tipo : 'outro',
            nome: String(arquivo.name || 'arquivo').slice(0, 200),
            mime: arquivo.type,
            tamanho: arquivo.size,
            caminho,
            origem: 'manual'
        }).select('id,venda_id,localizador,tipo,nome,mime,tamanho,caminho,origem,criado_em,excluido_em').single();
        if (error || !data) {
            await cliente().storage.from(BUCKET).remove([caminho]).catch(() => {});
            throw new Error('O arquivo subiu, mas não foi registrado. Tente de novo.');
        }
        return data;
    }

    // Abre a janela antes de buscar o link, para o navegador do celular não bloquear.
    async function abrir(documento) {
        const janela = root.open ? root.open('', '_blank') : null;
        try {
            const { data, error } = await cliente().storage.from(BUCKET).createSignedUrl(documento.caminho, 300);
            if (error || !data || !data.signedUrl) throw new Error('Documento indisponível.');
            if (janela) janela.location.href = data.signedUrl;
            else root.location.href = data.signedUrl;
        } catch (e) {
            if (janela) janela.close();
            throw e;
        }
    }

    // Excluir não apaga: o documento vai para a lixeira e o arquivo continua guardado.
    async function excluir(documento) {
        const quando = new Date().toISOString();
        const { error } = await cliente().from(TABELA).update({ excluido_em: quando }).eq('id', documento.id);
        if (error) throw new Error('Não foi possível mover o documento para a lixeira.');
        return quando;
    }

    async function restaurar(documento) {
        const { error } = await cliente().from(TABELA).update({ excluido_em: null }).eq('id', documento.id);
        if (error) throw new Error('Não foi possível restaurar o documento.');
    }

    function escapar(texto) {
        return String(texto ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function icone(mime) {
        return String(mime).startsWith('image/') ? 'bi-file-earmark-image' : 'bi-file-earmark-pdf';
    }

    function linhaHTML(doc, podeExcluir) {
        return `<li class="list-group-item d-flex align-items-center gap-2" data-doc-id="${escapar(doc.id)}">
            <i class="bi ${icone(doc.mime)} fs-5 text-primary"></i>
            <div class="flex-grow-1 text-break">
                <div class="fw-semibold">${escapar(ROTULOS[doc.tipo] || 'Outro')}</div>
                <small class="text-muted">${escapar(doc.nome)} · ${escapar(tamanhoLegivel(doc.tamanho))} · ${escapar(dataLegivel(doc.criado_em))}${doc.origem === 'claude' ? ' · enviado pelo Claude' : ''}</small>
            </div>
            <button type="button" class="btn btn-sm btn-outline-primary" data-acao="abrir">Abrir</button>
            ${doc.excluido_em ? '<button type="button" class="btn btn-sm btn-outline-success" data-acao="restaurar">Restaurar</button>'
                : podeExcluir ? '<button type="button" class="btn btn-sm btn-outline-danger" data-acao="excluir" title="Mover para a lixeira"><i class="bi bi-trash"></i></button>' : ''}
        </li>`;
    }

    // Painel completo (lista + anexar) para o formulário da venda.
    async function montarPainel(container, venda) {
        if (!container) return;
        // O mesmo quadro serve para todas as vendas. Antes de desenhar outra,
        // solta os cliques da venda anterior: sem isso, a lixeira e o anexar
        // continuavam agindo na venda aberta antes (ex.: lançar da caixa de
        // entrada depois de abrir outra venda).
        container.onclick = null;
        container.onchange = null;
        const vez = String((Number(container.dataset.painelVez) || 0) + 1);
        container.dataset.painelVez = vez;
        const aindaEsta = () => container.dataset.painelVez === vez;
        if (!venda || !venda.id) {
            container.innerHTML = '<p class="text-muted small mb-0">Salve a venda primeiro. Depois abra de novo para anexar documentos.</p>';
            return;
        }
        container.innerHTML = '<p class="text-muted small mb-0">Carregando documentos…</p>';
        let documentos = [];
        const desenhar = (mensagem = '', erro = false) => {
            const lista = documentosDaVenda(documentos, venda);
            const lixeira = lixeiraDaVenda(documentos, venda);
            container.innerHTML = `
                ${lista.length ? `<ul class="list-group mb-3">${lista.map(d => linhaHTML(d, true)).join('')}</ul>` : '<p class="text-muted small">Nenhum documento anexado ainda.</p>'}
                ${lixeira.length ? `<details class="mb-3"><summary class="small text-muted">Lixeira (${lixeira.length})</summary><ul class="list-group mt-2">${lixeira.map(d => linhaHTML(d, false)).join('')}</ul></details>` : ''}
                <div class="row g-2 align-items-end">
                    <div class="col-sm-4">
                        <label class="form-label small mb-1" for="docTipo">Tipo</label>
                        <select class="form-select form-select-sm" id="docTipo">
                            ${Object.entries(ROTULOS).map(([v, r]) => `<option value="${v}">${escapar(r)}</option>`).join('')}
                        </select>
                    </div>
                    <div class="col-sm-8">
                        <input type="file" class="d-none" id="docArquivo" accept="application/pdf,image/*">
                        <button type="button" class="btn btn-sm btn-success" data-acao="anexar"><i class="bi bi-plus-lg me-1"></i>Anexar documento</button>
                        <small class="text-muted ms-2">PDF ou imagem, até 10 MB</small>
                    </div>
                </div>
                <p class="small mt-2 mb-0 ${erro ? 'text-danger' : 'text-success'}" role="status">${escapar(mensagem)}</p>`;
        };
        try {
            documentos = await listarTodos();
            // Se outra venda foi aberta enquanto carregava, não desenha esta por cima.
            if (!aindaEsta()) return;
            desenhar();
        } catch (e) {
            if (aindaEsta()) container.innerHTML = `<p class="text-danger small mb-0">${escapar(e.message)}</p>`;
            return;
        }
        container.onclick = async evento => {
            const botao = evento.target.closest('button[data-acao]');
            if (!botao) return;
            const acao = botao.dataset.acao;
            if (acao === 'anexar') { container.querySelector('#docArquivo').click(); return; }
            const item = botao.closest('[data-doc-id]');
            const doc = documentos.find(d => String(d.id) === item?.dataset.docId);
            if (!doc) return;
            try {
                if (acao === 'abrir') await abrir(doc);
                if (acao === 'excluir') {
                    if (!root.confirm(`Mover "${doc.nome}" para a lixeira? Você pode restaurar depois.`)) return;
                    botao.disabled = true;
                    doc.excluido_em = await excluir(doc);
                    desenhar('Documento movido para a lixeira.');
                }
                if (acao === 'restaurar') {
                    botao.disabled = true;
                    await restaurar(doc);
                    doc.excluido_em = null;
                    desenhar('Documento restaurado.');
                }
            } catch (e) { desenhar(e.message, true); }
        };
        container.onchange = async evento => {
            if (evento.target.id !== 'docArquivo') return;
            const arquivo = evento.target.files && evento.target.files[0];
            if (!arquivo) return;
            const tipo = container.querySelector('#docTipo').value;
            const status = container.querySelector('[role="status"]');
            status.className = 'small mt-2 mb-0 text-muted';
            status.textContent = 'Enviando…';
            try {
                const novo = await enviar(venda, arquivo, tipo);
                documentos.unshift(novo);
                desenhar('Documento anexado.');
            } catch (e) { desenhar(e.message, true); }
        };
    }

    const api = {
        ROTULOS, LIMITE, TIPOS_ARQUIVO,
        normalizarCodigo, codigosDoTexto, codigosDaVenda, pertenceAVenda, documentosDaVenda, lixeiraDaVenda,
        validarArquivo, nomeSeguro, tamanhoLegivel,
        listarTodos, enviar, abrir, excluir, restaurar, montarPainel, linhaHTML
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.VendaDocumentos = api;
})(typeof window !== 'undefined' ? window : globalThis);
