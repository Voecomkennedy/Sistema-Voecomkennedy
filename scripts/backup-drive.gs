// Cópia semanal do Sistema VoeComKennedy para o Google Drive.
// Instalação: docs/BACKUP_SEMANAL_DRIVE.md
const CHAVE = 'COLE_A_CHAVE_AQUI';
const ENDERECO = 'https://qryobmqrkzddcvlvgfrp.supabase.co/functions/v1/backup-exportar';
const PASTA = 'Backup Sistema VoeComKennedy';
const MANTER = 12;

// Rode uma vez: cria o agendamento semanal e já faz a primeira cópia.
function instalar() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('fazerCopia').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(3).create();
  fazerCopia();
}

function fazerCopia() {
  const resposta = UrlFetchApp.fetch(ENDERECO, { method: 'post', headers: { 'x-chave': CHAVE }, muteHttpExceptions: true });
  if (resposta.getResponseCode() !== 200) throw new Error('A cópia falhou: ' + resposta.getResponseCode() + ' ' + resposta.getContentText().slice(0, 200));
  const texto = resposta.getContentText();
  const resumo = JSON.parse(texto).resumo;
  if (!resumo || !resumo.vendas) throw new Error('A cópia veio vazia. Nada foi salvo.');
  const pastas = DriveApp.getFoldersByName(PASTA);
  const pasta = pastas.hasNext() ? pastas.next() : DriveApp.createFolder(PASTA);
  const hoje = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd');
  pasta.createFile(resposta.getBlob().setName(`backup-voecomkennedy-${hoje}.json`).setContentType('application/json'));
  // Mantém só as últimas cópias.
  const arquivos = [];
  const it = pasta.getFiles();
  while (it.hasNext()) { const f = it.next(); if (f.getName().startsWith('backup-voecomkennedy-')) arquivos.push(f); }
  arquivos.sort((a, b) => b.getDateCreated() - a.getDateCreated());
  arquivos.slice(MANTER).forEach(f => f.setTrashed(true));
  Logger.log(JSON.stringify(resumo));
}
