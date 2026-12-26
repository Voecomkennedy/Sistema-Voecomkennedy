# Cotações feitas no Claude

O Claude monta a proposta em PDF no chat e grava o pedido em `public.entradas_claude` com `tipo = 'cotacao'`. Ao abrir Dashboard, Cotações ou Vendas, `js/cotacoes-claude.js` traz as pendentes para `emissao_cotacoes`, pelo mesmo caminho de gravação das telas (histórico e versão incluídos).

## Regras
- **Um pedido do cliente = uma cotação.** Datas, companhias e preços diferentes ficam em `opcoes`. A lista mostra o menor valor com "a partir de". Assim a conversão conta pedidos, não PDFs.
- **Sem duplicar:** o id da cotação vem do id da entrada; `entradasClaude` guarda o que já entrou.
- **Sem perder:** a entrada só vira `lancada` numa abertura seguinte, com a base já confirmada na nuvem. Excluir a cotação marca a entrada como `descartada`.
- **Cliente:** só é ligado com telefone igual ou nome completo igual em um único cadastro. Fora isso, fica sem vínculo até a venda.
- **Origem:** `origemCotacao` usa os mesmos valores de `origemVenda` e passa para a venda quando ela é ligada.
- **Convertida nunca é alterada** pela importação. Opção nova num pedido perdido reabre a cotação.

## Formato de `dados`
```json
{
  "pedido": "identificador do pedido, igual em todos os envios dele",
  "cliente": "Nome", "telefone": "opcional",
  "origem_cotacao": "Alerta do grupo | Atendimento direto | Indicação | Instagram | Outro",
  "cotado_em": "AAAA-MM-DD", "situacao": "aberta | perdida", "obs": "",
  "opcoes": [{ "origem": "GYN", "destino": "EZE", "data_ida": "AAAA-MM-DD", "data_volta": "AAAA-MM-DD",
    "companhia": "", "tarifa": "", "fonte": "", "hotel": "", "descricao": "",
    "adultos": 1, "criancas": 0, "bebes": 0, "pix": 0, "cartao": "", "link": "https://", "pdf": "https://" }]
}
```
- `chave` é única por envio. Outra opção ou "perdeu" = nova linha com o mesmo `pedido`.
- Para fechar como perdida: `situacao: "perdida"` e `opcoes: []`.
- Na entrada de venda, `pedido_cotacao` com o mesmo `pedido` liga a venda à cotação sozinha. Sem ele, a tela sugere e o vendedor confirma.

## Voltar atrás
Reverter o código basta: o site anterior lê a base com as cotações novas e ignora entradas do tipo `cotacao`. A migração só amplia a lista de tipos aceitos.
