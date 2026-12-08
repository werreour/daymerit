import { catalogs } from './index.js';
const keys = [
  'Your data',
  'Download Markdown files',
  'Preparing download…',
  'Download your activity log and scoring guide as Markdown files in a ZIP archive.',
  "Before closing Daymerit or deleting an account for inactivity, we will give at least one month's notice so you can download your data.",
  'Calendar changed. Refresh and try again.',
  'Export is too large for this browser. Contact help@daymerit.io.',
];
const rows: Record<string, string[]> = {
  ru: [
    'Ваши данные',
    'Скачать файлы Markdown',
    'Готовим архив…',
    'Скачайте журнал событий и бальник в виде файлов Markdown в ZIP-архиве.',
    'Перед закрытием Daymerit или удалением аккаунта за неактивность мы предупредим минимум за месяц, чтобы вы успели скачать данные.',
    'Календарь изменился. Обновите страницу и попробуйте снова.',
    'Архив слишком большой для этого браузера. Напишите на help@daymerit.io.',
  ],
  es: [
    'Tus datos',
    'Descargar archivos Markdown',
    'Preparando descarga…',
    'Descarga tu registro de actividades y guía de puntuación como archivos Markdown en un ZIP.',
    'Antes de cerrar Daymerit o eliminar una cuenta por inactividad, avisaremos con al menos un mes de antelación para que puedas descargar tus datos.',
    'El calendario ha cambiado. Actualiza la página e inténtalo de nuevo.',
    'La exportación es demasiado grande para este navegador. Escribe a help@daymerit.io.',
  ],
  pt: [
    'Os teus dados',
    'Descarregar ficheiros Markdown',
    'A preparar a transferência…',
    'Descarrega o registo de atividades e a guia de pontuação como ficheiros Markdown num arquivo ZIP.',
    'Antes de encerrar o Daymerit ou eliminar uma conta por inatividade, avisaremos com pelo menos um mês de antecedência para poderes descarregar os teus dados.',
    'O calendário mudou. Atualiza a página e tenta novamente.',
    'A exportação é demasiado grande para este navegador. Contacta help@daymerit.io.',
  ],
  fr: [
    'Vos données',
    'Télécharger les fichiers Markdown',
    'Préparation du téléchargement…',
    'Téléchargez votre journal d’activités et votre guide de points en fichiers Markdown dans une archive ZIP.',
    'Avant de fermer Daymerit ou de supprimer un compte pour inactivité, nous vous préviendrons au moins un mois à l’avance pour vous permettre de télécharger vos données.',
    'Le calendrier a changé. Actualisez la page et réessayez.',
    'L’exportation est trop volumineuse pour ce navigateur. Contactez help@daymerit.io.',
  ],
  de: [
    'Deine Daten',
    'Markdown-Dateien herunterladen',
    'Download wird vorbereitet…',
    'Lade dein Aktivitätsprotokoll und deine Punkteregeln als Markdown-Dateien in einem ZIP-Archiv herunter.',
    'Bevor wir Daymerit einstellen oder ein Konto wegen Inaktivität löschen, informieren wir dich mindestens einen Monat vorher, damit du deine Daten herunterladen kannst.',
    'Der Kalender wurde geändert. Lade die Seite neu und versuche es erneut.',
    'Der Export ist für diesen Browser zu groß. Kontaktiere help@daymerit.io.',
  ],
  it: [
    'I tuoi dati',
    'Scarica i file Markdown',
    'Preparazione del download…',
    'Scarica il registro delle attività e la guida ai punti come file Markdown in un archivio ZIP.',
    'Prima di chiudere Daymerit o eliminare un account per inattività, ti avviseremo con almeno un mese di anticipo per consentirti di scaricare i tuoi dati.',
    'Il calendario è cambiato. Aggiorna la pagina e riprova.',
    'L’esportazione è troppo grande per questo browser. Contatta help@daymerit.io.',
  ],
  uk: [
    'Ваші дані',
    'Завантажити файли Markdown',
    'Готуємо архів…',
    'Завантажте журнал активностей і довідник балів як файли Markdown у ZIP-архіві.',
    'Перед закриттям Daymerit або видаленням акаунта через неактивність ми попередимо щонайменше за місяць, щоб ви встигли завантажити дані.',
    'Календар змінився. Оновіть сторінку та спробуйте ще раз.',
    'Архів завеликий для цього браузера. Напишіть на help@daymerit.io.',
  ],
  ja: [
    'あなたのデータ',
    'Markdownファイルをダウンロード',
    'ダウンロードを準備中…',
    '活動ログとスコアガイドをMarkdownファイルのZIPアーカイブとしてダウンロードできます。',
    'Daymeritの終了や長期間未使用のアカウント削除の際は、データをダウンロードできるよう少なくとも1か月前にお知らせします。',
    'カレンダーが変更されました。ページを更新して再試行してください。',
    'このブラウザーではエクスポートのサイズが大きすぎます。help@daymerit.ioにお問い合わせください。',
  ],
  zh: [
    '你的数据',
    '下载Markdown文件',
    '正在准备下载…',
    '将活动日志和评分指南下载为ZIP压缩包中的Markdown文件。',
    '在关闭Daymerit或因长期未使用而删除账户之前，我们会至少提前一个月通知，以便你下载数据。',
    '日历已更改。请刷新页面后重试。',
    '导出内容过大，此浏览器无法处理。请联系help@daymerit.io。',
  ],
};
for (const key of keys) catalogs.en![key] = key;
for (const [language, values] of Object.entries(rows)) {
  if (values.length !== keys.length) throw Error('Incomplete export translation: ' + language);
  keys.forEach((key, index) => {
    catalogs[language]![key] = values[index]!;
  });
}
