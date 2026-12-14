# Caixa de entrada do Claude (vendas)

## O que é
As reservas emitidas que o Claude registra (cartão de embarque no Google Drive e painel "Reservas VoeComKennedy") passam a cair também numa tabela nova do Supabase, `public.entradas_claude`. Na página **Vendas** aparece o quadro **Vendas vindas do Claude** com cada entrada pendente.

## Como usar
1. Abra Vendas. Se houver entradas pendentes, o quadro aparece no topo.
2. Clique em **Lançar**: o formulário normal de nova venda abre preenchido (localizador, rota, datas, companhia, valores, origem da venda, forma de pagamento e data da venda). O cartão em PDF e os detalhes do Claude ficam em Observações.
3. Confira cliente, passageiros, fornecedor e pagamento. Os campos que o Claude não tem certeza ficam em branco de propósito.
4. Clique em **Salvar**. Só aí a venda entra no sistema, com as validações de sempre (inclusive o aviso de venda duplicada). A entrada sai da lista.
5. **Descartar** tira a entrada da lista sem apagar nada (fica marcada como descartada no banco).

## Segurança dos dados
- Tabela nova; nenhuma tabela existente foi alterada. `dados_app` continua sendo gravada só pelo formulário de Vendas.
- O painel só pode ler as entradas da própria conta e mudar a situação (`status`, `venda_id`). Os dados vindos do Claude não podem ser alterados pelo navegador.
- O Claude grava pelo conector do Supabase (chave de serviço), nunca pelo navegador.
- Antes de criar a tabela foi feita a cópia `public.backup_dados_app_20261214` de `dados_app` (mesmo conteúdo e mesma versão, conferidos por md5).

## Formato da entrada (`dados`)
Mesmos campos do painel de reservas: `localizador`, `cliente`, `comprador`, `passageiros`, `companhia`, `origem`, `destino`, `data_ida`, `data_volta`, `emissao`, `tipo` (`passagem` ou `pacote`), `nome_hotel`, `data_venda`, `origem_venda`, `pagamento`, `fornecedor`, `vendido`, `custo`, `recebido`, `lucro`, `saldo`, `pdf`, `pdf_volta`, `hotel_pdf`, `obs`.

## Testes
`node --test tests/entradas-claude.test.cjs` usa dados sintéticos e um Supabase falso; não acessa a conta real.
