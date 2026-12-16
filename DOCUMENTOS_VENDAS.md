# Documentos das vendas

Cartão de embarque, comprovante de pagamento, voucher e outros arquivos ficam guardados no próprio sistema, dentro de cada venda.

## Onde aparecem
- **Vendas** (`vendas.html`): ao abrir uma venda já salva, a parte "Documentos" lista os arquivos e tem o botão **Anexar documento** (PDF ou imagem, até 10 MB). Cada arquivo tem **Abrir** e **Excluir**.
- **Conversas** (`atendimento-conversas.html`): ao abrir uma conversa com telefone confirmado, a parte "Documentos das compras" mostra os documentos das vendas do cliente com o mesmo telefone (últimos 8 dígitos, cadastro em Pessoas). Só leitura.

## Onde ficam
- Arquivos: pasta privada `venda-documentos` do Supabase, numa subpasta com o id do usuário. Só o dono, logado, abre (link temporário de 5 minutos).
- Registro: tabela `public.venda_documentos` (venda, localizador, tipo, nome, tamanho, caminho, origem `manual` ou `claude`).
- Um documento aparece na venda quando `venda_id` é o da venda ou, sem `venda_id`, quando um dos códigos do campo `localizador` bate com localizador, localizador da volta ou número da compra da venda.

## Envio pelo Claude
O Claude não acessa a pasta direto. Ele grava o arquivo em base64 em `public.venda_documentos_entrada` (sem acesso pelo site). Um gatilho chama a função `venda-documentos-entrada`, que guarda o arquivo na pasta, registra em `venda_documentos` (origem `claude`) e apaga o conteúdo da entrada. Se algo falhar, a linha fica com `status = 'erro'` e o motivo; um agendamento a cada 15 minutos tenta de novo as pendentes.

## Arquivos
- `js/venda-documentos.js`: regras de ligação, envio, abertura, exclusão e o painel da venda.
- `js/conversa-documentos.mjs`: bloco da tela Conversas.
- `supabase/functions/venda-documentos-entrada/index.ts`: função que recebe os arquivos do Claude.
- `supabase/migrations/20261216124545_venda_documentos.sql` e `..._permissoes.sql`.
- `tests/venda-documentos.test.cjs`.
