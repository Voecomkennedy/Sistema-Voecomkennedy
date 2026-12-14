// ============================================
// Caixa de entrada do Claude (vendas)
// ============================================
// O Claude grava cada reserva/venda gerada lá (cartão de embarque) na tabela
// public.entradas_claude do Supabase. Esta página só LÊ essas entradas e
// preenche o formulário normal de Vendas. Nada é gravado nas vendas sem o
// vendedor conferir e clicar em Salvar. Depois de salvar, a entrada é marcada
// como "lancada"; o botão Descartar marca como "descartada" (nunca apaga).
(function(root) {
    'use strict';

    const TABELA = 'entradas_claude';

    function normalizar(texto) {
        return String(texto || '')
            .normalize('NFD').replace(/[̀-ͯ]/g, '')
            .toLowerCase().replace(/\s+/g, ' ').trim();
    }

    function numero(valor) {
        const n = Number(valor);
        return Number.isFinite(n) ? n : null;
    }

    // "LA9574297OCLM / HOWEVW" -> ["LA9574297OCLM", "HOWEVW"]
    function separarLocalizadores(texto) {
        return String(texto || '')
            .split(/[\/,;+]/)
            .map(item => item.trim().toUpperCase())
            .filter(Boolean);
    }

    // Primeira companhia citada ("LATAM (ida) + GOL (volta)" -> LA).
    function codigoCompanhia(texto, companhias) {
        const primeiro = normalizar(String(texto || '').split(/[+\/(]/)[0]);
        if (!primeiro) return '';
        const lista = companhias || [];
        const porCodigo = lista.find(c => normalizar(c.codigo) === primeiro);
        if (porCodigo) return porCodigo.codigo;
        const porNome = lista.filter(c => {
            const nome = normalizar(c.nome);
            return nome === primeiro || nome.split(' ')[0] === primeiro || nome.startsWith(primeiro + ' ');
        });
        return porNome.length === 1 ? porNome[0].codigo : '';
    }

    // Só sugere forma de pagamento quando o texto deixa claro.
    function formaPagamento(texto) {
        const t = normalizar(texto);
        if (!t) return { forma: '', parcelas: 1 };
        const temPix = t.includes('pix');
        const temCartao = t.includes('cartao') || t.includes('credito');
        if (temPix && temCartao) return { forma: '', parcelas: 1 }; // misto: vendedor escolhe
        const vezes = t.match(/(\d{1,2})\s*x/);
        if (temCartao && vezes && Number(vezes[1]) > 1) {
            return { forma: 'credito_parcelado', parcelas: Number(vezes[1]) };
        }
        if (temCartao) return { forma: 'credito', parcelas: 1 };
        if (temPix) return { forma: 'pix', parcelas: 1 };
        return { forma: '', parcelas: 1 };
    }

    function origemVenda(texto, opcoes) {
        const alvo = normalizar(texto);
        if (!alvo) return 'nao_informado';
        const par = Object.entries(opcoes || {}).find(([, rotulo]) => normalizar(rotulo) === alvo);
        return par ? par[0] : 'nao_informado';
    }

    // Cadastro só é escolhido sozinho quando o nome bate inteiro com um único registro.
    function pessoaPorNomeExato(nome, pessoas) {
        const alvo = normalizar(nome);
        if (!alvo) return null;
        const achados = (pessoas || []).filter(p => normalizar(p.nome) === alvo);
        return achados.length === 1 ? achados[0] : null;
    }

    // Fornecedor: o texto do Claude costuma trazer o nome e detalhes
    // ("Milha Plus, milheiro 28,50"). Só escolhe se um único cadastro aparece no texto.
    function fornecedorNoTexto(texto, fornecedores) {
        const alvo = normalizar(texto);
        if (!alvo) return null;
        const achados = (fornecedores || []).filter(f => {
            const nome = normalizar(f.nome);
            return nome.length >= 4 && alvo.includes(nome);
        });
        return achados.length === 1 ? achados[0] : null;
    }

    function formatarMoeda(valor) {
        const n = numero(valor);
        if (n === null) return '';
        return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }

    // Converte a entrada do Claude nos valores do formulário de Vendas.
    // Função pura: não lê nem grava nada.
    function mapearParaFormulario(dados, contexto = {}) {
        const d = dados || {};
        const vendido = numero(d.vendido);
        const custo = numero(d.custo);
        const recebido = numero(d.recebido);
        const pagamento = formaPagamento(d.pagamento);
        const cliente = pessoaPorNomeExato(d.comprador || d.cliente, contexto.clientes);
        const fornecedor = fornecedorNoTexto(d.fornecedor, contexto.fornecedores);
        const passageiros = Math.max(1, Math.min(9, parseInt(d.passageiros, 10) || 1));

        let statusPagamento = '';
        if (vendido !== null && recebido !== null) {
            if (recebido >= vendido) statusPagamento = 'recebido';
            else if (recebido > 0) statusPagamento = 'parcial';
            else statusPagamento = 'pendente';
        }

        const linhasObs = ['Lançada a partir da caixa de entrada do Claude.'];
        if (d.comprador) linhasObs.push(`Cliente de referência: ${d.comprador}`);
        if (d.cliente && d.cliente !== d.comprador) linhasObs.push(`Passageiro principal: ${d.cliente}`);
        if (d.companhia) linhasObs.push(`Companhia: ${d.companhia}`);
        if (d.emissao) linhasObs.push(`Emissão: ${d.emissao}`);
        if (d.fornecedor) linhasObs.push(`Fornecedor (Claude): ${d.fornecedor}`);
        if (d.pagamento) linhasObs.push(`Pagamento (Claude): ${d.pagamento}`);
        if (numero(d.saldo)) linhasObs.push(`Saldo a receber: ${formatarMoeda(d.saldo)}`);
        if (d.obs) linhasObs.push(`Obs.: ${d.obs}`);
        if (d.pdf) linhasObs.push(`Cartão: ${d.pdf}`);
        if (d.pdf_volta) linhasObs.push(`Cartão da volta: ${d.pdf_volta}`);
        if (d.hotel_pdf) linhasObs.push(`Voucher do hotel: ${d.hotel_pdf}`);

        return {
            tipoVenda: d.tipo === 'pacote' ? 'pacote' : 'aereo',
            nomeHotel: d.tipo === 'pacote' ? String(d.nome_hotel || '') : '',
            localizadores: separarLocalizadores(d.localizador),
            origem: String(d.origem || '').toUpperCase(),
            destino: String(d.destino || '').toUpperCase(),
            dataEmbarque: d.data_ida || '',
            dataVolta: d.data_volta || '',
            companhiaAerea: codigoCompanhia(d.companhia, contexto.companhias),
            quantidadePassageiros: passageiros,
            clienteId: cliente ? cliente.id : '',
            nomeBuscaCliente: d.comprador || d.cliente || '',
            clienteViaja: Boolean(cliente) && normalizar(d.cliente) === normalizar(cliente.nome),
            fornecedorId: fornecedor ? fornecedor.id : '',
            origemVenda: origemVenda(d.origem_venda, contexto.origensVenda),
            formaPagamento: pagamento.forma,
            parcelas: pagamento.parcelas,
            valorVenda: vendido,
            valorCusto: custo,
            statusPagamento,
            valorRecebido: recebido,
            dataVenda: d.data_venda || '',
            dataPagamento: d.data_venda || '',
            observacoes: linhasObs.join('\n')
        };
    }

    function resumo(entrada) {
        const d = (entrada && entrada.dados) || {};
        const rota = [d.origem, d.destino].filter(Boolean).join(' → ');
        return {
            id: entrada && entrada.id,
            localizador: (entrada && entrada.chave) || d.localizador || '',
            nome: d.comprador || d.cliente || 'Sem nome',
            rota,
            dataVenda: d.data_venda || '',
            dataIda: d.data_ida || '',
            valor: formatarMoeda(d.vendido),
            tipo: d.tipo === 'pacote' ? 'Pacote' : 'Passagem'
        };
    }

    // ===== Acesso ao Supabase (só leitura + marcar situação) =====
    function cliente() {
        return typeof root.getSupabaseClient === 'function' ? root.getSupabaseClient() : null;
    }

    async function listarPendentes() {
        const c = cliente();
        if (!c || typeof c.from !== 'function') return [];
        const { data, error } = await c
            .from(TABELA)
            .select('id, chave, dados, status, criado_em')
            .eq('tipo', 'venda')
            .eq('status', 'pendente')
            .order('criado_em', { ascending: true });
        if (error) throw error;
        return data || [];
    }

    async function marcar(id, status, vendaId = null) {
        const c = cliente();
        if (!c || typeof c.from !== 'function') throw new Error('Sem conexão com a nuvem.');
        const { error } = await c
            .from(TABELA)
            .update({ status, venda_id: vendaId, atualizado_em: new Date().toISOString() })
            .eq('id', id)
            .eq('status', 'pendente');
        if (error) throw error;
        return true;
    }

    const api = {
        normalizar, separarLocalizadores, codigoCompanhia, formaPagamento, origemVenda,
        pessoaPorNomeExato, fornecedorNoTexto, mapearParaFormulario, resumo,
        listarPendentes,
        marcarLancada: (id, vendaId) => marcar(id, 'lancada', vendaId == null ? null : String(vendaId)),
        descartar: id => marcar(id, 'descartada', null)
    };

    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.EntradasClaude = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
