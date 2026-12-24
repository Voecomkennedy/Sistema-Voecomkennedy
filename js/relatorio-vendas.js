// Relatório de vendas com itinerário (tela Vendas > "Exportar relatório").
// Funções puras: só leem as vendas que a tela já filtrou e montam o arquivo.
// Nada é gravado no banco nem no navegador.
(function (global) {
    'use strict';

    const Tipos = global.VendaTipos || (typeof require === 'function' ? require('./venda-tipos.js') : null);

    const CABECALHO = Object.freeze([
        'Data da venda',
        'Localizadores',
        'Cliente',
        'Produto',
        'Itinerário',
        'Ida / início',
        'Volta / fim',
        'Companhia',
        'Voo',
        'Hotel',
        'Passageiros (qtd.)',
        'Nomes dos passageiros',
        'Fornecedor',
        'Situação',
        'Pagamento',
        'Forma de pagamento',
        'Vendido',
        'Custo',
        'Lucro',
        'Recebido',
        'Origem da venda'
    ]);

    const SITUACAO = {
        emitida: 'Emitida',
        cancelada: 'Cancelada',
        reembolso_parcial: 'Reembolso parcial',
        reembolso_total: 'Reembolso total',
        nao_informado: 'Não informado'
    };

    const PAGAMENTO = {
        recebido: 'Recebido',
        parcial: 'Parcial',
        pendente: 'Pendente',
        nao_informado: 'Não informado'
    };

    function texto(valor) {
        return valor === undefined || valor === null ? '' : String(valor).trim();
    }

    function data(iso) {
        return Tipos.formatarData(texto(iso).slice(0, 10));
    }

    function dataHora(iso, hora) {
        const d = data(iso);
        if (!d) return '';
        const h = texto(hora);
        return h ? `${d} ${h}` : d;
    }

    function numero(valor) {
        const n = Number(valor);
        if (!Number.isFinite(n)) return '';
        return n.toFixed(2).replace('.', ',');
    }

    function unicos(lista) {
        return [...new Set(lista.map(texto).filter(Boolean))];
    }

    // ctx: {
    //   pessoa(id) -> {nome} | null
    //   financeiro(venda) -> StorageManager.obterResumoFinanceiroVenda
    //   codigos(venda) -> localizadores da venda
    //   companhias(venda) -> códigos das companhias da venda
    //   nomeCompanhia(codigo) -> nome
    //   nomeAeroporto(codigo) -> cidade
    //   origemVenda(valor) -> rótulo
    // }
    function local(codigo, ctx) {
        const c = texto(codigo).toUpperCase();
        if (!c) return '';
        const nome = texto(ctx.nomeAeroporto ? ctx.nomeAeroporto(c) : '');
        return nome ? `${nome} (${c})` : c;
    }

    function linha(venda, ctx) {
        const v = venda || {};
        const cliente = ctx.pessoa(v.clienteId);
        const financeiro = ctx.financeiro(v);
        const semVoo = Tipos.resumoSemVoo(v);

        let itinerario;
        let inicio;
        let fim;
        if (semVoo) {
            itinerario = semVoo.titulo;
            inicio = data(semVoo.inicio);
            fim = data(semVoo.fim);
        } else {
            const ida = local(v.origem, ctx);
            const destino = local(v.destino, ctx);
            const partes = [ida, destino].filter(Boolean);
            if (texto(v.dataVolta) && ida) partes.push(ida);
            itinerario = partes.join(' → ');
            inicio = dataHora(v.dataEmbarque, v.horaEmbarque);
            fim = texto(v.dataVolta) ? dataHora(v.dataVolta, v.horaVolta) : 'Só ida';
        }

        const companhias = semVoo ? [] : ctx.companhias(v)
            .map(codigo => {
                const nome = texto(ctx.nomeCompanhia ? ctx.nomeCompanhia(codigo) : '');
                return nome || codigo;
            });

        const passageiros = Array.isArray(v.passageiros) ? v.passageiros : [];
        const nomes = unicos(passageiros.map(p => p && p.nome));
        const qtd = Number(v.quantidadePassageiros) > 0 ? Number(v.quantidadePassageiros) : (nomes.length || '');

        const fornecedores = unicos([v.fornecedorId, v.fornecedorId2]
            .filter(Boolean)
            .map(id => {
                const f = ctx.pessoa(id);
                return f && f.nome;
            }));

        let situacao = v.statusVenda ? (SITUACAO[financeiro.statusVenda] || financeiro.statusVenda) : 'Não informado';
        if (v.excluidaEm) situacao += ' (arquivada)';

        const hotel = texto(v.nomeHotel);
        const mostrarHotel = hotel && (Tipos.tipoDaVenda(v) === 'pacote' || Tipos.tipoDaVenda(v) === 'hotel');

        return [
            data(v.dataVenda),
            ctx.codigos(v).join(' | ') || texto(v.numeroCompra),
            texto(cliente && cliente.nome),
            Tipos.rotuloTipo(v),
            itinerario,
            inicio,
            fim,
            unicos(companhias).join(' + '),
            semVoo ? '' : texto(v.numeroVoo),
            mostrarHotel ? hotel : '',
            qtd,
            nomes.join(', '),
            fornecedores.join(' + '),
            situacao,
            PAGAMENTO[financeiro.statusPagamento] || 'Não informado',
            Tipos.descreverPagamento(v).replace(/\s/g, ' '),
            numero(financeiro.receitaProjetada),
            numero(financeiro.custoLiquido),
            numero(financeiro.lucroProjetado),
            financeiro.receitaRealizada === null ? '' : numero(financeiro.receitaRealizada),
            ctx.origemVenda ? ctx.origemVenda(v.origemVenda) : ''
        ];
    }

    function montar(vendas, ctx) {
        return [CABECALHO.slice(), ...(vendas || []).map(v => linha(v, ctx))];
    }

    // Mesma proteção do CSV do Balanço: célula que começa com = + - @ não vira fórmula.
    function celula(valor) {
        let t = String(valor ?? '');
        if (/^[=+\-@]/.test(t)) t = `'${t}`;
        return `"${t.replace(/"/g, '""')}"`;
    }

    // Ponto e vírgula e BOM: abre certo no Excel em português, como o do Balanço.
    function paraCsv(linhas) {
        return '\ufeff' + linhas.map(l => l.map(celula).join(';')).join('\r\n');
    }

    // Contexto a partir do que a tela de Vendas já carrega.
    function contextoDaTela(storage, atribuicao, aeroportos) {
        const pessoas = new Map(storage.getPessoas().map(p => [String(p.id), p]));
        const aeroportosPorCodigo = new Map((aeroportos || []).map(a => [String(a.codigo).toUpperCase(), a]));
        return {
            pessoa: id => (id === undefined || id === null || id === '') ? null : (pessoas.get(String(id)) || null),
            financeiro: v => storage.obterResumoFinanceiroVenda(v),
            codigos: v => storage.getCodigosVenda(v),
            companhias: v => storage.getCodigosCompanhiasVenda(v),
            nomeCompanhia: c => (storage.getCompanhiaByCodigo(c) || {}).nome || '',
            nomeAeroporto: c => (aeroportosPorCodigo.get(c) || {}).nome || '',
            origemVenda: valor => atribuicao.rotulo('venda', valor)
        };
    }

    const api = { CABECALHO, montar, linha, paraCsv, celula, contextoDaTela };
    global.RelatorioVendas = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
