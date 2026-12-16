# Cópia semanal no Google Drive

O plano grátis do Supabase não guarda backup. Toda segunda-feira, de madrugada, um script no Google
do Kennedy busca uma cópia completa do sistema e salva na pasta **Backup Sistema VoeComKennedy** do Drive.
Ficam guardadas as 12 últimas cópias (cerca de 3 meses).

O que vai na cópia: vendas, clientes e pessoas, cotações, caixa de entrada do Claude, documentos das vendas
(os arquivos), conversas do atendimento, registro dos lembretes enviados e o histórico de versões.

## Como instalar (uma vez só)

1. No Supabase, abra **Table Editor**, tabela **backup_config**, e copie o valor da coluna **chave**.
2. Abra https://script.google.com logado na conta Google do Drive e clique em **Novo projeto**.
3. Apague o que estiver escrito e cole o conteúdo de `scripts/backup-drive.gs`.
4. Na linha `const CHAVE = 'COLE_A_CHAVE_AQUI';`, troque o texto pela chave copiada no passo 1.
5. Salve (ícone de disquete), escolha a função **instalar** no menu de cima e clique em **Executar**.
6. O Google pede permissão para o script acessar o Drive e a internet. Autorize com a sua conta.

Pronto: a primeira cópia sai na hora e as próximas toda segunda.
Para conferir, abra a pasta **Backup Sistema VoeComKennedy** no Drive.

## Como restaurar

O arquivo é um JSON. O Claude consegue ler e devolver ao banco a venda, o cliente ou o documento que faltar.
