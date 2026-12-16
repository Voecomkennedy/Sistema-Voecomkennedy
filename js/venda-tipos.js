// Tipos de venda (aéreo, pacote, hotel, veículo, serviço) e formas de pagamento.
// Funções puras: não leem nem gravam nada. Vendas antigas sem os campos novos
// continuam com o mesmo sentido (sem tipo = aéreo; sem juros/quem = não informado).
(function (global) {
    'use strict';

    const TIPOS = Object.freeze({
        aereo: 'Passagem',
        pacote: 'Pacote',
        hotel: 'Hotel',
        veiculo: 'Aluguel de veículo',
        servico: 'Serviço'
    });

    const FORMAS = Object.freeze({
        pix: 'PIX',
        dinheiro: 'Dinheiro',
        debito: 'Cartão de débito',
        credito: 'Crédito à vista',
        credito_parcelado: 'Crédito parcelado',
        misto: 'Pagamento misto'
    });

    // Formas aceitas em cada parte de um pagamento misto.
    const FORMAS_PARTE = Object.freeze(['pix', 'dinheiro', 'debito', 'credito', 'credito_parcelado']);

    function texto(valor) {
        return typeof valor === 'string' ? valor.trim() : '';
    }

    function tipoDaVenda(venda) {
        const tipo = venda && venda.tipoVenda;
        if (tipo && Object.hasOwn(TIPOS, tipo)) return tipo;
        if (venda && venda.isPacote) return 'pacote';
        return 'aereo';
    }

    // Venda com voo: aéreo, ou pacote com o item Aéreo (vendas antigas de pacote
    // sem itens marcados contam como com aéreo, como já era antes).
    function temVoo(venda) {
        const tipo = tipoDaVenda(venda);
        if (tipo === 'aereo') return true;
        if (tipo === 'pacote') return !(venda.itensPacote && venda.itensPacote.aereo === false);
        return false;
    }

    function centavos(valor) {
        if (typeof valor === 'number') return Number.isFinite(valor) ? Math.round(valor * 100) : NaN;
        const t = texto(String(valor ?? '')).replace(/[R$\s]/g, '');
        if (!t) return NaN;
        const normal = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
        const n = Number(normal);
        return Number.isFinite(n) ? Math.round(n * 100) : NaN;
    }

    function moeda(valor) {
        const n = Number(valor);
        if (!Number.isFinite(n)) return '';
        return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }

    // Confere as partes de um pagamento misto contra o valor da venda.
    // Retorna a mensagem de erro, ou '' quando está tudo certo.
    function validarPagamentoMisto(partes, valorVenda) {
        const lista = Array.isArray(partes) ? partes : [];
        if (lista.length < 2) return 'Pagamento misto precisa de pelo menos duas partes.';
        let soma = 0;
        for (let i = 0; i < lista.length; i++) {
            const parte = lista[i] || {};
            const n = i + 1;
            if (!FORMAS_PARTE.includes(parte.forma)) return `Escolha a forma da parte ${n}.`;
            const c = centavos(parte.valor);
            if (!Number.isFinite(c) || c <= 0) return `Informe o valor da parte ${n}.`;
            if (parte.forma === 'credito_parcelado') {
                const p = Number(parte.parcelas);
                if (!Number.isInteger(p) || p < 2 || p > 24) return `Informe em quantas vezes foi a parte ${n}.`;
            }
            soma += c;
        }
        const total = centavos(valorVenda);
        if (!Number.isFinite(total) || total <= 0) return 'Informe o valor da venda antes das partes do pagamento.';
        if (soma !== total) {
            return `A soma das partes (${moeda(soma / 100)}) precisa ser igual ao valor da venda (${moeda(total / 100)}).`;
        }
        return '';
    }

    function descreverParcelado(parcelas, juros, por) {
        let t = `Crédito parcelado em ${Number(parcelas) || 1}x`;
        if (juros === 'sem_juros') t += ' sem juros';
        else if (juros === 'com_juros') t += ' com juros';
        if (por === 'operadora') t += ' pela operadora';
        else if (por === 'agencia') t += ' pela agência';
        return t;
    }

    function descreverParte(parte) {
        const p = parte || {};
        const forma = p.forma === 'credito_parcelado'
            ? descreverParcelado(p.parcelas, p.juros, p.por)
            : (FORMAS[p.forma] || p.forma || 'Forma não informada');
        return `${forma}: ${moeda(p.valor)}`;
    }

    // Texto curto da forma de pagamento, para lista, PDF e resumo.
    function descreverPagamento(venda) {
        const v = venda || {};
        if (v.formaPagamento === 'misto') {
            const partes = Array.isArray(v.pagamentos) ? v.pagamentos : [];
            return partes.length ? partes.map(descreverParte).join(' + ') : FORMAS.misto;
        }
        if (v.formaPagamento === 'credito_parcelado') {
            return descreverParcelado(v.parcelas, v.parcelamentoJuros, v.parcelamentoPor);
        }
        return FORMAS[v.formaPagamento] || v.formaPagamento || 'Não informada';
    }

    function formatarData(iso) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto(iso));
        return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
    }

    function periodo(inicio, fim) {
        const a = formatarData(inicio);
        const b = formatarData(fim);
        if (a && b) return `${a} a ${b}`;
        return a || b;
    }

    // Resumo do que foi vendido, para vendas sem voo (lista, painel, PDF).
    // Para vendas com voo devolve null: quem chama mostra a rota do voo.
    function resumoSemVoo(venda) {
        const v = venda || {};
        if (temVoo(v)) return null;
        const tipo = tipoDaVenda(v);
        const hotel = v.hotel || {};
        const veiculo = v.veiculo || {};
        const servico = v.servico || {};
        if (tipo === 'servico') {
            return {
                titulo: texto(servico.descricao) || 'Serviço',
                detalhe: texto(servico.referencia) ? `Ref.: ${texto(servico.referencia)}` : '',
                inicio: texto(servico.data),
                fim: ''
            };
        }
        if (tipo === 'veiculo') {
            return {
                titulo: [texto(veiculo.locadora) || 'Aluguel de veículo', texto(veiculo.cidade)].filter(Boolean).join(' · '),
                detalhe: periodo(veiculo.retirada, veiculo.devolucao),
                inicio: texto(veiculo.retirada),
                fim: texto(veiculo.devolucao)
            };
        }
        // Hotel, ou pacote sem aéreo (o hotel é a referência).
        if (tipo === 'hotel' || (v.itensPacote && v.itensPacote.hotel)) {
            return {
                titulo: [texto(v.nomeHotel) || 'Hotel', texto(hotel.cidade)].filter(Boolean).join(' · '),
                detalhe: periodo(hotel.checkin, hotel.checkout),
                inicio: texto(hotel.checkin),
                fim: texto(hotel.checkout)
            };
        }
        if (v.itensPacote && v.itensPacote.veiculo) {
            return {
                titulo: [texto(veiculo.locadora) || 'Aluguel de veículo', texto(veiculo.cidade)].filter(Boolean).join(' · '),
                detalhe: periodo(veiculo.retirada, veiculo.devolucao),
                inicio: texto(veiculo.retirada),
                fim: texto(veiculo.devolucao)
            };
        }
        return { titulo: TIPOS[tipo], detalhe: '', inicio: '', fim: '' };
    }

    const api = {
        TIPOS, FORMAS, FORMAS_PARTE,
        tipoDaVenda, temVoo, rotuloTipo: venda => TIPOS[tipoDaVenda(venda)],
        centavos, validarPagamentoMisto, descreverPagamento, descreverParte, descreverParcelado,
        resumoSemVoo, formatarData
    };
    global.VendaTipos = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
