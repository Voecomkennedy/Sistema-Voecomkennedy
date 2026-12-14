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
            sugestoesCliente: cliente ? [] : pessoasParecidas(d, contexto.clientes),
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
        pessoaPorNomeExato, pessoaCombinaBusca, pessoasParecidas, fornecedorNoTexto, mapearParaFormulario, resumo,
        listarPendentes,
        marcarLancada: (id, vendaId) => marcar(id, 'lancada', vendaId == null ? null : String(vendaId)),
        descartar: id => marcar(id, 'descartada', null)
    };

    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.EntradasClaude = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
