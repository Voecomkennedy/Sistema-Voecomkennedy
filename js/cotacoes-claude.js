// ============================================
// Cotações feitas no Claude
// ============================================
// O Claude grava cada pedido de cotação na tabela public.entradas_claude
// (tipo "cotacao"). Ao abrir o Dashboard, Cotações ou Vendas, este módulo traz
// as pendentes para emissao_cotacoes pelo mesmo caminho de gravação das telas.
//
// Regras que evitam perda e duplicidade:
// - Um pedido do cliente = uma cotação. As opções (datas, companhias, preços)
//   ficam dentro dela, em "opcoes". Assim a conversão conta pedidos.
// - O id da cotação vem do id da entrada, então repetir não duplica.
// - A entrada só é marcada como "lancada" numa abertura seguinte, quando a
//   cotação já está confirmada na nuvem. Até lá continua "pendente".
// - Nada é apagado: excluir a cotação marca a entrada como "descartada".
(function (root) {
    'use strict';

    const TABELA = 'entradas_claude';
    const atribuicao = () => root.Atribuicao || (typeof require === 'function' ? require('./atribuicao.js') : null);

    const texto = valor => String(valor ?? '').trim();
    const normalizar = valor => texto(valor).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
    const CONECTORES = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
    const palavras = valor => normalizar(valor).split(' ').filter(p => p && !CONECTORES.has(p));
    const data = valor => (/^\d{4}-\d{2}-\d{2}$/.test(texto(valor)) ? texto(valor) : '');
    const inteiro = valor => Math.max(0, parseInt(valor, 10) || 0);
    const valor = v => {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
    };

    // Só abre endereço https comum; qualquer outra coisa é ignorada.
    function linkSeguro(endereco) {
        try {
            const url = new URL(texto(endereco));
            return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
        } catch (_) { return ''; }
    }

    // Aceita a chave ("alerta_grupo") ou o rótulo ("Alerta do grupo").
    function origem(informada) {
        const opcoes = atribuicao()?.venda || {};
        const alvo = normalizar(informada);
        const par = Object.entries(opcoes).find(([chave, rotulo]) => chave === alvo || normalizar(rotulo) === alvo);
        return par ? par[0] : 'nao_informado';
    }

    function mapearOpcao(o) {
        const item = o || {};
        const adultos = inteiro(item.adultos), criancas = inteiro(item.criancas), bebes = inteiro(item.bebes);
        return {
            origem: texto(item.origem).toUpperCase(), destino: texto(item.destino).toUpperCase(),
            dataIda: data(item.data_ida), dataVolta: data(item.data_volta),
            companhia: texto(item.companhia), tarifa: texto(item.tarifa), fonte: texto(item.fonte),
            hotel: texto(item.hotel), descricao: texto(item.descricao),
            adultos: adultos || (criancas || bebes ? 0 : 1), criancas, bebes,
            valorPix: valor(item.pix), cartao: texto(item.cartao),
            link: linkSeguro(item.link), pdf: linkSeguro(item.pdf)
        };
    }

    const assinatura = o => JSON.stringify([o.origem, o.destino, o.dataIda, o.dataVolta, normalizar(o.companhia),
        normalizar(o.tarifa), normalizar(o.hotel), normalizar(o.descricao), o.valorPix, o.adultos, o.criancas, o.bebes]);

    function juntarOpcoes(atuais, novas) {
        const lista = [...(atuais || [])];
        const vistas = new Set(lista.map(assinatura));
        for (const nova of novas) {
            if (vistas.has(assinatura(nova))) continue;
            vistas.add(assinatura(nova));
            lista.push(nova);
        }
        return lista;
    }

    // Campos que a lista, a busca e a conversão já usam. A opção de menor valor
    // representa o pedido; as demais continuam guardadas em "opcoes".
    function resumoDasOpcoes(opcoes) {
        const comValor = opcoes.filter(o => o.valorPix > 0);
        const o = (comValor.length ? comValor : opcoes).slice().sort((a, b) => a.valorPix - b.valorPix)[0];
        const total = o.adultos + o.criancas + o.bebes || 1;
        return {
            origem: o.origem, destino: o.destino, companhiaAerea: o.companhia, tipoTarifa: o.tarifa,
            tipoViagem: o.dataVolta ? 'ida-volta' : 'so-ida',
            linkCompanhia: o.link, dataSaidaIda: o.dataIda, dataSaidaVolta: o.dataVolta,
            adultos: o.adultos, criancas: o.criancas, bebes: o.bebes, totalPassageiros: total,
            valorTotalPix: o.valorPix, valorPorPessoa: Math.round(o.valorPix / total * 100) / 100
        };
    }

    // O contato só é ligado quando não há dúvida: telefone igual ou nome completo
    // igual, em um único cadastro. Só o primeiro nome nunca liga ninguém.
    function contatoCerto(dados, clientes) {
        const final = t => { const d = texto(t).replace(/\D/g, ''); return d.length >= 8 ? d.slice(-8) : ''; };
        const tel = final(dados.telefone);
        const nome = normalizar(dados.cliente);
        const porTelefone = tel ? (clientes || []).filter(c => [c.telefone, c.telefone2].some(t => final(t) === tel)) : [];
        if (porTelefone.length === 1 && palavras(porTelefone[0].nome)[0] === palavras(nome)[0]) return porTelefone[0];
        if (palavras(nome).length < 2) return null;
        const porNome = (clientes || []).filter(c => normalizar(c.nome) === nome);
        return porNome.length === 1 ? porNome[0] : null;
    }

    function dataDoPedido(dados, entrada) {
        const dia = data(dados.cotado_em);
        const quando = new Date(dia ? `${dia}T12:00:00-03:00` : entrada.criado_em);
        if (Number.isNaN(quando.getTime())) throw new Error('data da cotação inválida');
        return quando.toISOString();
    }

    // Aplica as entradas sobre a lista de cotações. Função pura: devolve uma nova
    // lista e o que aconteceu com cada entrada. Rodar de novo não muda nada.
    function aplicar(cotacoes, entradas, clientes, agora = new Date().toISOString()) {
        const lista = [...cotacoes];
        const resultado = { novas: 0, atualizadas: 0, problemas: [] };
        const jaEntrou = new Set(lista.flatMap(c => (c.entradasClaude || []).map(String)));
        for (const entrada of entradas) {
            const idEntrada = texto(entrada?.id);
            if (!idEntrada || jaEntrou.has(idEntrada)) continue;
            try {
                const d = entrada.dados || {};
                const pedido = texto(d.pedido) || texto(entrada.chave);
                const situacao = d.situacao === 'perdida' ? 'perdida' : 'aberta';
                const opcoes = (Array.isArray(d.opcoes) ? d.opcoes : []).map(mapearOpcao);
                if (opcoes.some(o => !o.destino && !o.hotel && !o.descricao)) throw new Error('opção sem destino');
                const novaOrigem = origem(d.origem_cotacao);
                // Uma cotação já convertida não é mexida: opção nova vira outro pedido.
                const indice = lista.findIndex(c => c.pedidoClaude === pedido && c.status !== 'convertida');
                if (indice >= 0) {
                    const atual = lista[indice];
                    const todas = juntarOpcoes(atual.opcoes, opcoes);
                    // Opção nova reabre um pedido perdido (o cliente voltou a pedir).
                    const status = situacao === 'perdida' ? 'perdida' : (opcoes.length ? 'aberta' : atual.status);
                    lista[indice] = {
                        ...atual, ...(opcoes.length ? resumoDasOpcoes(todas) : {}), opcoes: todas, status,
                        origemCotacao: novaOrigem !== 'nao_informado' ? novaOrigem : (atual.origemCotacao || 'nao_informado'),
                        observacao: texto(d.obs) || atual.observacao || '',
                        entradasClaude: [...(atual.entradasClaude || []), idEntrada], dataAtualizacao: agora
                    };
                    resultado.atualizadas++;
                } else {
                    if (!opcoes.length) throw new Error('pedido sem nenhuma opção');
                    const contato = contatoCerto(d, clientes);
                    const criada = dataDoPedido(d, entrada);
                    lista.push({
                        id: `claude-${idEntrada}`, origemRegistro: 'claude', pedidoClaude: pedido, entradasClaude: [idEntrada],
                        ...(contato ? { clienteId: contato.id } : {}),
                        nomeCliente: contato?.nome || texto(d.cliente) || 'Sem nome',
                        origemCotacao: novaOrigem, opcoes, ...resumoDasOpcoes(opcoes),
                        horaSaidaIda: '', dataChegadaIda: '', horaChegadaIda: '', tempoTotalIda: '', temConexaoIda: '', paradasIda: [],
                        horaSaidaVolta: '', dataChegadaVolta: '', horaChegadaVolta: '', tempoTotalVolta: '', temConexaoVolta: '', paradasVolta: [],
                        numParcelas: null, valorParcela: null, totalParcelado: null, bagagemIncluida: '',
                        observacao: texto(d.obs), status: situacao,
                        dataCriacao: criada, dataCadastro: agora, dataAtualizacao: agora
                    });
                    resultado.novas++;
                }
                jaEntrou.add(idEntrada);
            } catch (erro) {
                resultado.problemas.push({ id: idEntrada, chave: texto(entrada.chave), motivo: erro.message });
            }
        }
        return { cotacoes: lista, resultado };
    }

    // ===== Qual cotação em aberto virou esta venda? =====
    // Só sugere. Quem confirma é o vendedor (ou o "pedido_cotacao" que o Claude manda).
    function cotacoesParaVenda(venda, cotacoes, pessoas, limite = 3) {
        const v = venda || {};
        const nomePessoa = id => (pessoas || []).find(p => String(p.id) === String(id))?.nome || '';
        const nomeVenda = palavras(nomePessoa(v.clienteId) || v.nome);
        const achadas = [];
        for (const c of cotacoes || []) {
            if ((c.status || 'aberta') !== 'aberta') continue;
            const mesmoPedido = Boolean(v.pedido) && c.pedidoClaude === v.pedido;
            const temContato = c.clienteId != null && c.clienteId !== '';
            // Contatos cadastrados e diferentes nunca são a mesma pessoa.
            if (!mesmoPedido && temContato && v.clienteId && String(c.clienteId) !== String(v.clienteId)) continue;
            const nomeCotacao = palavras(c.nomeCliente);
            const mesmoContato = temContato && v.clienteId && String(c.clienteId) === String(v.clienteId);
            const comuns = nomeCotacao.filter(p => nomeVenda.includes(p)).length;
            const mesmoNome = comuns > 0 && nomeCotacao[0] === nomeVenda[0];
            const opcoes = c.opcoes?.length ? c.opcoes : [{ destino: c.destino, dataIda: c.dataSaidaIda }];
            const mesmoDestino = Boolean(v.destino) && opcoes.some(o => o.destino === v.destino);
            const mesmaData = Boolean(v.dataEmbarque) && opcoes.some(o => o.dataIda === v.dataEmbarque);
            if (!mesmoPedido && !mesmoContato && !mesmoNome) continue;
            // Só o primeiro nome em comum é pouco: precisa bater também a viagem.
            if (!mesmoPedido && !mesmoContato && comuns < 2 && !mesmoDestino && !mesmaData) continue;
            achadas.push({ cotacao: c, mesmoPedido, pontos: (mesmoPedido ? 100 : 0) + (mesmoContato ? 20 : 0) +
                Math.min(comuns, 3) * 3 + (mesmoDestino ? 10 : 0) + (mesmaData ? 10 : 0) });
        }
        return achadas.sort((a, b) => b.pontos - a.pontos ||
            String(b.cotacao.dataCriacao || '').localeCompare(String(a.cotacao.dataCriacao || ''))).slice(0, limite);
    }

    // ===== Supabase: lê as pendentes e marca a situação =====
    const nuvem = () => {
        const c = typeof root.getSupabaseClient === 'function' ? root.getSupabaseClient() : null;
        return c && typeof c.from === 'function' ? c : null;
    };

    async function listarPendentes() {
        const c = nuvem();
        if (!c) return [];
        const { data: linhas, error } = await c.from(TABELA).select('id, chave, dados, status, criado_em')
            .eq('tipo', 'cotacao').eq('status', 'pendente').order('criado_em', { ascending: true });
        if (error) throw error;
        return linhas || [];
    }

    async function marcar(ids, status) {
        const c = nuvem();
        if (!c) throw new Error('Sem conexão com a nuvem.');
        for (const id of ids) {
            const { error } = await c.from(TABELA).update({ status, atualizado_em: new Date().toISOString() })
                .eq('id', id).eq('tipo', 'cotacao').eq('status', 'pendente');
            if (error) throw error;
        }
    }

    // Uma importação por vez nesta aba.
    let emAndamento = null;
    function importar() {
        return emAndamento || (emAndamento = executar().finally(() => { emAndamento = null; }));
    }

    async function executar() {
        // Confirmado = a base local não tem envio pendente antes de começar.
        const confirmada = root.IntegrityStore?.ready === true && root.IntegrityStore.state?.pending === false;
        const pendentes = await listarPendentes();
        if (!pendentes.length) return { novas: 0, atualizadas: 0, problemas: [] };
        const guardadas = new Set(root.StorageManager.getCotacoes().flatMap(c => (c.entradasClaude || []).map(String)));
        const prontas = pendentes.filter(e => guardadas.has(String(e.id)));
        const faltam = pendentes.filter(e => !guardadas.has(String(e.id)));
        if (confirmada && prontas.length) {
            try { await marcar(prontas.map(e => e.id), 'lancada'); }
            catch (erro) { console.error('Cotações do Claude: marcação fica para a próxima abertura.', erro); }
        }
        if (!faltam.length) return { novas: 0, atualizadas: 0, problemas: [] };
        const resultado = await root.StorageManager.gravar('importarCotacoesClaude', [faltam]);
        if (resultado.problemas.length) console.error('Cotações do Claude que não entraram:', resultado.problemas);
        return resultado;
    }

    const api = {
        origem, mapearOpcao, resumoDasOpcoes, contatoCerto, aplicar, cotacoesParaVenda, linkSeguro, listarPendentes, importar,
        descartar: cotacao => marcar(cotacao?.entradasClaude || [], 'descartada')
    };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.CotacoesClaude = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
