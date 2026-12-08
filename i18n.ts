// Display order follows worldwide total speakers (native and second-language).
// Source: Ethnologue, summarized at https://www.visualcapitalist.com/ranked-the-worlds-most-spoken-languages-in-2026/
export const languages: Record<string, readonly [string, string]> = {
  en: ['English', 'en-GB'],
  zh: ['简体中文', 'zh-CN'],
  es: ['Español', 'es-ES'],
  fr: ['Français', 'fr-FR'],
  pt: ['Português', 'pt-PT'],
  ru: ['Русский', 'ru-RU'],
  de: ['Deutsch', 'de-DE'],
  ja: ['日本語', 'ja-JP'],
  it: ['Italiano', 'it-IT'],
  uk: ['Українська', 'uk-UA'],
};
const keys =
  `Month|Week|Scoring guide|How points work|Activity log|Activities|Context|Description|Statistics|Points for the day|Points for the week|Points for the month|No entries yet.|No entries yet|No rules yet. Tell the bot how you want to score an activity.|Daily points, daily target 20|Daily target · 20|Per {unit}|Version {version} · Edit via Telegram or MCP|Choose month and year|Calendar sections|Previous period|Next period|Calendar details|Back|Confirm in Telegram|Open the bot and approve this browser. Your calendar will open here automatically.|Try again|Choose a month|Month and year|Cancel|Open|This sign-in request has expired.|Sign-in was declined in Telegram.|Waiting for approval. Reconnecting…|Approve sign-in in Telegram|Could not prepare sign-in. Please try again.|Could not load activities.|Could not connect to the server.|Loading your calendar…|no entries|points|Settings|Language|MCP access|Connect your agent directly. Each token can read and edit only your calendar and scoring guide.|Token name|Create token|Revoke|Copy|Token copied|Save this token now. It will only be shown once.|No tokens yet.|Close|Could not save your changes. Please try again.|MCP endpoint|Your calendar is private to your Telegram account.|Calendar language|Daymerit — activity calendar|Copied|Sign out`.split(
    '|',
  );
const rows: Record<string, string> = {
  ru: `Месяц|Неделя|Бальник|Как начисляются баллы|Журнал событий|События|Контекст|Описание|Статистика|Баллы за день|Баллы за неделю|Баллы за месяц|Пока нет записей.|Пока нет записей|Правил пока нет. Скажите боту, как оценивать активность.|Баллы по дням, дневная норма 20|Дневная норма · 20|За {unit}|Версия {version} · Правки через Telegram или MCP|Выбрать месяц и год|Разделы календаря|Предыдущий месяц|Следующий месяц|Подробности календаря|Назад|Подтвердить в Telegram|Откройте бота и подтвердите вход. Календарь откроется здесь автоматически.|Повторить|Выбрать месяц|Месяц и год|Отмена|Открыть|Срок действия запроса входа истёк.|Вход отклонён в Telegram.|Ожидаем подтверждения. Переподключение…|Подтвердите вход в Telegram|Не удалось подготовить вход. Попробуйте ещё раз.|Не удалось загрузить события.|Не удалось подключиться к серверу.|Загружаем календарь…|нет записей|баллы|Настройки|Язык|Доступ по MCP|Подключите своего агента напрямую. Каждый токен даёт доступ только к вашему календарю и бальнику.|Название токена|Создать токен|Отозвать|Копировать|Токен скопирован|Сохраните токен сейчас. Он показывается только один раз.|Токенов пока нет.|Закрыть|Не удалось сохранить изменения. Попробуйте ещё раз.|Адрес MCP|Ваш календарь доступен только вашему Telegram-аккаунту.|Язык календаря|Daymerit — календарь событий|Скопировано|Выйти`,
  es: `Mes|Semana|Guía de puntos|Cómo funcionan los puntos|Registro de actividades|Actividades|Contexto|Descripción|Estadísticas|Puntos del día|Puntos de la semana|Puntos del mes|Aún no hay registros.|Aún no hay registros|Aún no hay reglas. Dile al bot cómo quieres puntuar una actividad.|Puntos diarios, objetivo diario 20|Objetivo diario · 20|Por {unit}|Versión {version} · Editar por Telegram o MCP|Elegir mes y año|Secciones del calendario|Mes anterior|Mes siguiente|Detalles del calendario|Atrás|Confirmar en Telegram|Abre el bot y autoriza este navegador. Tu calendario se abrirá aquí automáticamente.|Reintentar|Elegir un mes|Mes y año|Cancelar|Abrir|Esta solicitud de acceso ha caducado.|Acceso rechazado en Telegram.|Esperando autorización. Reconectando…|Autoriza el acceso en Telegram|No se pudo preparar el acceso. Inténtalo de nuevo.|No se pudieron cargar las actividades.|No se pudo conectar al servidor.|Cargando tu calendario…|sin registros|puntos|Ajustes|Idioma|Acceso MCP|Conecta tu agente directamente. Cada token solo permite leer y editar tu calendario y guía de puntos.|Nombre del token|Crear token|Revocar|Copiar|Token copiado|Guarda este token ahora. Solo se mostrará una vez.|Aún no hay tokens.|Cerrar|No se pudieron guardar los cambios. Inténtalo de nuevo.|Dirección MCP|Tu calendario es privado para tu cuenta de Telegram.|Idioma del calendario|Daymerit — calendario de actividades|Copiado|Cerrar sesión`,
  pt: `Mês|Semana|Guia de pontos|Como funcionam os pontos|Registo de atividades|Atividades|Contexto|Descrição|Estatísticas|Pontos do dia|Pontos da semana|Pontos do mês|Ainda não há registos.|Ainda não há registos|Ainda não há regras. Diz ao bot como queres pontuar uma atividade.|Pontos diários, objetivo diário 20|Objetivo diário · 20|Por {unit}|Versão {version} · Editar pelo Telegram ou MCP|Escolher mês e ano|Secções do calendário|Mês anterior|Mês seguinte|Detalhes do calendário|Voltar|Confirmar no Telegram|Abre o bot e autoriza este navegador. O teu calendário abre aqui automaticamente.|Tentar novamente|Escolher um mês|Mês e ano|Cancelar|Abrir|Este pedido de acesso expirou.|Acesso recusado no Telegram.|A aguardar autorização. A restabelecer ligação…|Autoriza o acesso no Telegram|Não foi possível preparar o acesso. Tenta novamente.|Não foi possível carregar as atividades.|Não foi possível ligar ao servidor.|A carregar o calendário…|sem registos|pontos|Definições|Idioma|Acesso MCP|Liga o teu agente diretamente. Cada token só permite ler e editar o teu calendário e guia de pontos.|Nome do token|Criar token|Revogar|Copiar|Token copiado|Guarda este token agora. Só será mostrado uma vez.|Ainda não há tokens.|Fechar|Não foi possível guardar as alterações. Tenta novamente.|Endereço MCP|O teu calendário é privado para a tua conta do Telegram.|Idioma do calendário|Daymerit — calendário de atividades|Copiado|Terminar sessão`,
  fr: `Mois|Semaine|Barème|Comment fonctionnent les points|Journal d’activités|Activités|Contexte|Description|Statistiques|Points du jour|Points de la semaine|Points du mois|Aucune activité pour le moment.|Aucune activité|Aucune règle pour le moment. Indiquez au bot comment noter une activité.|Points quotidiens, objectif quotidien 20|Objectif quotidien · 20|Par {unit}|Version {version} · Modifier via Telegram ou MCP|Choisir le mois et l’année|Sections du calendrier|Mois précédent|Mois suivant|Détails du calendrier|Retour|Confirmer dans Telegram|Ouvrez le bot et autorisez ce navigateur. Votre calendrier s’ouvrira ici automatiquement.|Réessayer|Choisir un mois|Mois et année|Annuler|Ouvrir|Cette demande de connexion a expiré.|Connexion refusée dans Telegram.|En attente d’autorisation. Reconnexion…|Autorisez la connexion dans Telegram|Impossible de préparer la connexion. Réessayez.|Impossible de charger les activités.|Impossible de se connecter au serveur.|Chargement du calendrier…|aucune activité|points|Paramètres|Langue|Accès MCP|Connectez directement votre agent. Chaque jeton permet uniquement de lire et modifier votre calendrier et votre barème.|Nom du jeton|Créer un jeton|Révoquer|Copier|Jeton copié|Enregistrez ce jeton maintenant. Il ne sera affiché qu’une seule fois.|Aucun jeton pour le moment.|Fermer|Impossible d’enregistrer les modifications. Réessayez.|Adresse MCP|Votre calendrier est privé et lié à votre compte Telegram.|Langue du calendrier|Daymerit — calendrier d’activités|Copié|Se déconnecter`,
  de: `Monat|Woche|Punkteregeln|So funktionieren Punkte|Aktivitätsprotokoll|Aktivitäten|Kontext|Beschreibung|Statistik|Punkte für den Tag|Punkte für die Woche|Punkte für den Monat|Noch keine Einträge.|Noch keine Einträge|Noch keine Regeln. Teile dem Bot mit, wie du eine Aktivität bewerten möchtest.|Tagespunkte, Tagesziel 20|Tagesziel · 20|Pro {unit}|Version {version} · Über Telegram oder MCP bearbeiten|Monat und Jahr wählen|Kalenderbereiche|Vorheriger Monat|Nächster Monat|Kalenderdetails|Zurück|In Telegram bestätigen|Öffne den Bot und bestätige diesen Browser. Dein Kalender öffnet sich hier automatisch.|Erneut versuchen|Monat wählen|Monat und Jahr|Abbrechen|Öffnen|Diese Anmeldeanfrage ist abgelaufen.|Anmeldung in Telegram abgelehnt.|Warten auf Bestätigung. Verbindung wird hergestellt…|Anmeldung in Telegram bestätigen|Die Anmeldung konnte nicht vorbereitet werden. Versuche es erneut.|Aktivitäten konnten nicht geladen werden.|Keine Verbindung zum Server möglich.|Dein Kalender wird geladen…|keine Einträge|Punkte|Einstellungen|Sprache|MCP-Zugriff|Verbinde deinen Agenten direkt. Jeder Token erlaubt nur das Lesen und Bearbeiten deines Kalenders und deiner Punkteregeln.|Tokenname|Token erstellen|Widerrufen|Kopieren|Token kopiert|Speichere diesen Token jetzt. Er wird nur einmal angezeigt.|Noch keine Tokens.|Schließen|Änderungen konnten nicht gespeichert werden. Versuche es erneut.|MCP-Adresse|Dein Kalender ist nur für dein Telegram-Konto zugänglich.|Kalendersprache|Daymerit — Aktivitätskalender|Kopiert|Abmelden`,
  it: `Mese|Settimana|Guida ai punti|Come funzionano i punti|Registro attività|Attività|Contesto|Descrizione|Statistiche|Punti del giorno|Punti della settimana|Punti del mese|Nessuna attività per ora.|Nessuna attività|Non ci sono ancora regole. Di’ al bot come vuoi valutare un’attività.|Punti giornalieri, obiettivo giornaliero 20|Obiettivo giornaliero · 20|Per {unit}|Versione {version} · Modifica tramite Telegram o MCP|Scegli mese e anno|Sezioni del calendario|Mese precedente|Mese successivo|Dettagli del calendario|Indietro|Conferma su Telegram|Apri il bot e autorizza questo browser. Il calendario si aprirà qui automaticamente.|Riprova|Scegli un mese|Mese e anno|Annulla|Apri|Questa richiesta di accesso è scaduta.|Accesso rifiutato su Telegram.|In attesa di autorizzazione. Riconnessione…|Autorizza l’accesso su Telegram|Impossibile preparare l’accesso. Riprova.|Impossibile caricare le attività.|Impossibile connettersi al server.|Caricamento del calendario…|nessuna attività|punti|Impostazioni|Lingua|Accesso MCP|Collega direttamente il tuo agente. Ogni token permette di leggere e modificare solo il tuo calendario e la tua guida ai punti.|Nome del token|Crea token|Revoca|Copia|Token copiato|Salva questo token ora. Verrà mostrato una sola volta.|Nessun token per ora.|Chiudi|Impossibile salvare le modifiche. Riprova.|Indirizzo MCP|Il tuo calendario è privato e legato al tuo account Telegram.|Lingua del calendario|Daymerit — calendario delle attività|Copiato|Esci`,
  uk: `Місяць|Тиждень|Довідник балів|Як нараховуються бали|Журнал подій|Події|Контекст|Опис|Статистика|Бали за день|Бали за тиждень|Бали за місяць|Записів поки немає.|Записів поки немає|Правил поки немає. Скажіть боту, як оцінювати активність.|Бали за днями, денна норма 20|Денна норма · 20|За {unit}|Версія {version} · Редагування через Telegram або MCP|Вибрати місяць і рік|Розділи календаря|Попередній місяць|Наступний місяць|Подробиці календаря|Назад|Підтвердити в Telegram|Відкрийте бота та підтвердьте вхід. Календар відкриється тут автоматично.|Спробувати ще раз|Вибрати місяць|Місяць і рік|Скасувати|Відкрити|Термін дії запиту входу минув.|Вхід відхилено в Telegram.|Очікуємо підтвердження. Відновлення з’єднання…|Підтвердьте вхід у Telegram|Не вдалося підготувати вхід. Спробуйте ще раз.|Не вдалося завантажити події.|Не вдалося з’єднатися із сервером.|Завантажуємо календар…|немає записів|бали|Налаштування|Мова|Доступ MCP|Підключіть свого агента напряму. Кожен токен дає доступ лише до вашого календаря та довідника балів.|Назва токена|Створити токен|Відкликати|Копіювати|Токен скопійовано|Збережіть токен зараз. Він відображається лише один раз.|Токенів поки немає.|Закрити|Не вдалося зберегти зміни. Спробуйте ще раз.|Адреса MCP|Ваш календар доступний лише вашому обліковому запису Telegram.|Мова календаря|Daymerit — календар подій|Скопійовано|Вийти`,
  ja: `月|週|スコアガイド|ポイントの仕組み|活動ログ|活動|背景|説明|統計|選択日のポイント|選択週のポイント|選択月のポイント|まだ記録がありません。|記録なし|ルールがありません。活動の採点方法をボットに伝えてください。|日別ポイント、1日の目標20|1日の目標 · 20|{unit}あたり|バージョン {version} · Telegram または MCP で編集|年月を選択|カレンダーの区分|前の月|次の月|カレンダーの詳細|戻る|Telegramで確認|ボットを開き、このブラウザーのログインを承認してください。カレンダーが自動的に開きます。|再試行|月を選択|年月|キャンセル|開く|ログイン申請の有効期限が切れました。|Telegramでログインが拒否されました。|承認を待っています。再接続中…|Telegramでログインを承認|ログインの準備ができませんでした。もう一度お試しください。|活動を読み込めませんでした。|サーバーに接続できませんでした。|カレンダーを読み込み中…|記録なし|ポイント|設定|言語|MCPアクセス|エージェントを直接接続できます。各トークンで読み書きできるのは、ご自分のカレンダーとスコアガイドだけです。|トークン名|トークンを作成|無効にする|コピー|トークンをコピーしました|今すぐこのトークンを保存してください。表示は今回のみです。|トークンはありません。|閉じる|変更を保存できませんでした。もう一度お試しください。|MCPアドレス|カレンダーはご自分のTelegramアカウント専用です。|カレンダーの言語|Daymerit — 活動カレンダー|コピーしました|ログアウト`,
  zh: `月|周|评分指南|积分规则|活动日志|活动|背景|描述|统计|该日积分|该周积分|该月积分|暂无记录。|暂无记录|暂无规则。请告诉机器人如何为活动评分。|每日积分，每日目标20|每日目标 · 20|每{unit}|版本 {version} · 通过 Telegram 或 MCP 编辑|选择年月|日历分区|上个月|下个月|日历详情|返回|在Telegram中确认|打开机器人并批准此浏览器登录，日历将在此处自动打开。|重试|选择月份|年月|取消|打开|此登录请求已过期。|登录已在Telegram中被拒绝。|等待批准，正在重新连接…|请在Telegram中批准登录|无法准备登录，请重试。|无法加载活动。|无法连接服务器。|正在加载日历…|无记录|积分|设置|语言|MCP访问|直接连接您的智能体。每个令牌仅允许读取和编辑您自己的日历与评分指南。|令牌名称|创建令牌|撤销|复制|令牌已复制|请立即保存此令牌，它只会显示一次。|暂无令牌。|关闭|无法保存更改，请重试。|MCP地址|日历仅对您的Telegram账户开放。|日历语言|Daymerit — 活动日历|已复制|退出登录`,
};
export const catalogs: Record<string, Record<string, string>> = {
  en: Object.fromEntries(keys.map((k) => [k, k])),
};
for (const [code, row] of Object.entries(rows)) {
  const values = row.split('|');
  if (values.length !== keys.length)
    throw Error('Incomplete translation: ' + code + ' ' + values.length + '/' + keys.length);
  catalogs[code] = Object.fromEntries(keys.map((k, i) => [k, values[i] || k]));
}
const tokenNames: Record<string, string> = {
  en: 'MCP token',
  ru: 'Токен MCP',
  es: 'Token MCP',
  pt: 'Token MCP',
  fr: 'Jeton MCP',
  de: 'MCP-Token',
  it: 'Token MCP',
  uk: 'Токен MCP',
  ja: 'MCPトークン',
  zh: 'MCP令牌',
};
keys.push('MCP token');
for (const code of Object.keys(catalogs))
  catalogs[code]!['MCP token'] = tokenNames[code] || 'MCP token';
let language = 'en';
if (typeof window !== 'undefined') {
  try {
    language =
      window.localStorage.getItem('ritm-language') || navigator.language.split('-')[0] || 'en';
  } catch {
    /* Storage may be blocked; retain the language in memory. */
  }
}
if (!languages[language]) language = 'en';
export const getLanguage = () => language;
export const getLocale = () => languages[language]![1];
export function t(key: string, values: Record<string, string | number> = {}) {
  return (catalogs[language]![key] || key).replace(/\{(\w+)\}/g, (_: string, name: string) =>
    String(values[name] ?? '{' + name + '}'),
  );
}
export function translateStatic() {
  for (const id of ['connection-message', 'settings-error']) {
    const node = document.getElementById(id);
    if (!node) continue;
    const key = keys.find((key) =>
      Object.values(catalogs).some((catalog) => catalog[key] === node.textContent),
    );
    if (key) node.textContent = t(key);
  }
  document.documentElement.lang = language;
  document.title = t('Daymerit — activity calendar');
  document
    .querySelectorAll('[data-i18n]')
    .forEach((node) => (node.textContent = t((node as HTMLElement).dataset.i18n || '')));
  for (const attribute of ['aria-label', 'title', 'placeholder'])
    document
      .querySelectorAll('[data-i18n-' + attribute + ']')
      .forEach((node) =>
        node.setAttribute(attribute, t(node.getAttribute('data-i18n-' + attribute) || '')),
      );
}
export function setLanguage(code: string) {
  if (!languages[code]) return;
  language = code;
  try {
    localStorage.setItem('ritm-language', code);
  } catch {
    /* Storage may be blocked; retain the language in memory. */
  }
  translateStatic();
  document.dispatchEvent(new CustomEvent('ritm-language', { detail: code }));
}
