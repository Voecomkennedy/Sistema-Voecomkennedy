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

    // Companhia de cada localizador (mesma ordem de separarLocalizadores).
    // Aceita "companhias_localizadores": ["LATAM", "GOL"] ou o texto
    // "LATAM (ida) + GOL (volta)" quando há 2 localizadores. Vazio = mesma da venda.
    function companhiasPorLocalizador(d, localizadores, companhias) {
        if (!localizadores || localizadores.length < 2) return [];
        let nomes = Array.isArray(d.companhias_localizadores) ? d.companhias_localizadores.map(String) : [];
        if (!nomes.length) {
            const partesTexto = String(d.companhia || '').split('+').map(t => t.trim()).filter(Boolean);
            if (partesTexto.length === localizadores.length) nomes = partesTexto;
        }
        if (!nomes.length) return [];
        const codigos = localizadores.map((_, i) => codigoCompanhia(nomes[i] || '', companhias));
        return codigos.slice(1).some(c => c && c !== codigos[0]) ? codigos : [];
    }

    function jurosNoTexto(t) {
        if (t.includes('sem juros') || t.includes('s/ juros')) return 'sem_juros';
        if (t.includes('com juros')) return 'com_juros';
        return '';
    }

    // Só sugere forma de pagamento quando o texto deixa claro.
    function formaPagamento(texto) {
        const t = normalizar(texto);
        if (!t) return { forma: '', parcelas: 1 };
        const temPix = t.includes('pix') || t.includes('dinheiro');
        const temCartao = t.includes('cartao') || t.includes('credito');
        // Misto: abre as partes vazias para o vendedor conferir os valores.
        if (temPix && temCartao) return { forma: 'misto', parcelas: 1 };
        const vezes = t.match(/(\d{1,2})\s*x/);
        if (temCartao && vezes && Number(vezes[1]) > 1) {
            return {
                forma: 'credito_parcelado', parcelas: Number(vezes[1]),
                juros: jurosNoTexto(t), por: t.includes('operadora') ? 'operadora' : ''
            };
        }
        if (temCartao) return { forma: 'credito', parcelas: 1 };
        if (temPix) return { forma: 'pix', parcelas: 1 };
        return { forma: '', parcelas: 1 };
    }

    const FORMAS_PARTE = ['pix', 'dinheiro', 'debito', 'credito', 'credito_parcelado'];

    // Partes de um pagamento misto vindas do Claude: [{forma, valor, parcelas, juros, por}].
    function partesPagamento(lista) {
        if (!Array.isArray(lista)) return [];
        return lista.map(item => {
            const i = item || {};
            const forma = FORMAS_PARTE.includes(i.forma) ? i.forma : formaPagamento(i.forma).forma;
            const parte = { forma: FORMAS_PARTE.includes(forma) ? forma : '', valor: numero(i.valor) };
            if (parte.forma === 'credito_parcelado') {
                parte.parcelas = parseInt(i.parcelas, 10) || 2;
                parte.juros = ['sem_juros', 'com_juros'].includes(i.juros) ? i.juros : (jurosNoTexto(normalizar(i.juros)) || 'sem_juros');
                parte.por = ['operadora', 'agencia'].includes(i.por) ? i.por : 'operadora';
            }
            return parte;
        }).filter(p => p.forma || p.valor !== null);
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

    // ===== Busca de cliente mais tolerante =====
    // "de", "da", "dos"... não ajudam a achar ninguém.
    const CONECTORES = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

    function palavras(texto) {
        return normalizar(texto).split(' ').filter(p => p && !CONECTORES.has(p));
    }

    function digitos(texto) {
        return String(texto || '').replace(/\D/g, '');
    }

    // Últimos 8 dígitos do telefone: ignora DDI, DDD e o 9 extra.
    function finalTelefone(texto) {
        const d = digitos(texto);
        return d.length >= 8 ? d.slice(-8) : '';
    }

    // A pessoa aparece na busca quando: o texto aparece no nome ou CPF (como antes),
    // ou todas as palavras digitadas aparecem no nome em qualquer ordem
    // ("ursula bragagnollo" acha "Ursula Duarte Bragagnollo"),
    // ou os números digitados batem com CPF ou telefone.
    function pessoaCombinaBusca(pessoa, termo) {
        const alvo = normalizar(termo);
        if (!alvo) return true;
        const p = pessoa || {};
        if (normalizar(p.nome).includes(alvo) || normalizar(p.cpf).includes(alvo)) return true;
        const busca = palavras(termo);
        const nome = palavras(p.nome);
        if (busca.length && busca.every(t => nome.some(n => n.startsWith(t)))) return true;
        const d = digitos(termo);
        if (d.length >= 6 && d.length === alvo.replace(/[\s().+-]/g, '').length) {
            if (digitos(p.cpf).includes(d)) return true;
            const fim = finalTelefone(d);
            const telefones = [p.telefone, p.telefone2].map(digitos).filter(Boolean);
            if (telefones.some(t => t.includes(d) || (fim && t.endsWith(fim)))) return true;
        }
        return false;
    }

    // Cadastros que PODEM ser a mesma pessoa, para o vendedor decidir.
    // Nunca escolhe sozinho: só sugere. Mesmo CPF ou telefone pesa mais;
    // depois, mesmo primeiro nome com mais sobrenomes em comum.
    function pessoasParecidas(dados, pessoas, limite = 5) {
        const d = dados || {};
        const tokens = palavras(d.comprador || d.cliente);
        const cpf = digitos(d.cpf);
        const tel = finalTelefone(d.telefone);
        const achados = [];
        for (const p of pessoas || []) {
            const nome = palavras(p.nome);
            let pontos = 0;
            let motivo = '';
            if (cpf.length === 11 && digitos(p.cpf) === cpf) { pontos += 100; motivo = 'mesmo CPF'; }
            if (tel && [p.telefone, p.telefone2].some(t => finalTelefone(t) === tel)) {
                pontos += 50; motivo = motivo || 'mesmo telefone';
            }
            if (tokens.length && nome.length && tokens[0] === nome[0]) {
                pontos += 10 * nome.filter(t => tokens.includes(t)).length;
                motivo = motivo || 'mesmo primeiro nome';
            }
            if (pontos > 0) achados.push({ pessoa: p, pontos, motivo });
        }
        achados.sort((a, b) => b.pontos - a.pontos ||
            String(a.pessoa.nome || '').localeCompare(String(b.pessoa.nome || ''), 'pt-BR'));
        return achados.slice(0, limite).map(({ pessoa, motivo }) => ({
            id: pessoa.id, nome: pessoa.nome || '', cpf: pessoa.cpf || '', telefone: pessoa.telefone || '', motivo
        }));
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
        const partes = partesPagamento(d.pagamentos);
        if (partes.length >= 2) pagamento.forma = 'misto';
        const TIPOS = ['aereo', 'pacote', 'hotel', 'veiculo', 'servico'];
        const tipo = TIPOS.includes(d.tipo) ? d.tipo : 'aereo';
        const nomeHotel = String(d.nome_hotel || d.hotel || '');
        // Pacote só tem aéreo quando a entrada traz dados de voo.
        const pacoteComAereo = Boolean(d.companhia || d.data_ida || d.origem);
        const semVazios = obj => {
            const limpo = Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, String(v || '').trim()]).filter(([, v]) => v));
            return Object.keys(limpo).length ? limpo : null;
        };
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
            tipoVenda: tipo,
            itensPacote: tipo === 'pacote'
                ? { aereo: pacoteComAereo, hotel: Boolean(nomeHotel || d.checkin), veiculo: Boolean(d.locadora) }
                : {},
            nomeHotel: tipo === 'pacote' || tipo === 'hotel' ? nomeHotel : '',
            hotel: tipo === 'pacote' || tipo === 'hotel'
                ? semVazios({ cidade: d.cidade, checkin: d.checkin, checkout: d.checkout }) : null,
            veiculo: tipo === 'veiculo' || (tipo === 'pacote' && d.locadora)
                ? semVazios({ locadora: d.locadora, cidade: d.cidade, retirada: d.retirada, devolucao: d.devolucao }) : null,
            servico: tipo === 'servico'
                ? semVazios({ descricao: d.descricao || d.servico, data: d.data_servico || d.data_venda, referencia: d.referencia }) : null,
            numeroCompra: String(d.numero_compra || '').toUpperCase(),
            localizadores: separarLocalizadores(d.localizador),
            companhiasLocalizadores: companhiasPorLocalizador(d, separarLocalizadores(d.localizador), contexto.companhias),
            origem: String(d.origem || '').toUpperCase(),
            destino: String(d.destino || '').toUpperCase(),
            dataEmbarque: d.data_ida || '',
            dataVolta: d.data_volta || '',
            companhiaAerea: codigoCompanhia(d.companhia, contexto.companhias),
            quantidadePassageiros: passageiros,
            clienteId: cliente ? cliente.id : '',
            nomeBuscaCliente: d.comprador || d.cliente || '',
            sugestoesCliente: cliente ? [] : pessoasParecidas(d, contexto.clientes),
            clienteViaja: Boolean(cliente) && normalizar(d.cliente) === normalizar(cliente.nome),
            fornecedorId: fornecedor ? fornecedor.id : '',
            origemVenda: origemVenda(d.origem_venda, contexto.origensVenda),
            formaPagamento: pagamento.forma,
            parcelas: pagamento.parcelas,
            parcelamentoJuros: ['sem_juros', 'com_juros'].includes(d.juros) ? d.juros : (pagamento.juros || ''),
            parcelamentoPor: ['operadora', 'agencia'].includes(d.parcelado_por) ? d.parcelado_por : (pagamento.por || ''),
            pagamentos: pagamento.forma === 'misto' ? partes : [],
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
        const rota = [d.origem, d.destino].filter(Boolean).join(' → ') || String(d.nome_hotel || d.locadora || d.descricao || '');
        return {
            id: entrada && entrada.id,
            localizador: (entrada && entrada.chave) || d.localizador || '',
            nome: d.comprador || d.cliente || 'Sem nome',
            rota,
            dataVenda: d.data_venda || '',
            dataIda: d.data_ida || '',
            valor: formatarMoeda(d.vendido),
            tipo: ({ pacote: 'Pacote', hotel: 'Hotel', veiculo: 'Aluguel de veículo', servico: 'Serviço' })[d.tipo] || 'Passagem'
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
        normalizar, separarLocalizadores, codigoCompanhia, formaPagamento, partesPagamento, origemVenda,
        pessoaPorNomeExato, pessoaCombinaBusca, pessoasParecidas, fornecedorNoTexto, mapearParaFormulario, resumo,
        listarPendentes,
        marcarLancada: (id, vendaId) => marcar(id, 'lancada', vendaId == null ? null : String(vendaId)),
        descartar: id => marcar(id, 'descartada', null)
    };

    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.EntradasClaude = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
