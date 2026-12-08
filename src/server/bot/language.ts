import { languageCode } from '../auth/users.js';
const en = [
  'Sign-in to Daymerit',
  'Site',
  'Requested',
  'Approximate IP location',
  'IP',
  'Network',
  'Device and browser',
  'Platform',
  'Browser timezone',
  'Network timezone',
  'Language',
  'Screen',
  'Unavailable',
  'These details were provided by the browser. Approve only if you opened this request. The link expires in 10 minutes.',
  'Approve sign-in',
  'Decline',
  'Sign-in approved. Return to your browser.',
  'Sign-in declined.',
  'This sign-in has already been approved.',
  'This sign-in was declined.',
  'Tell me what you want to record. I will use your scoring guide to save it. You can also change scoring rules, edit or remove entries. To sign into the website, open its Telegram link.',
  'I could not finish this request. Any completed changes are saved; please check the calendar before asking me to retry.',
  'This sign-in request has expired. Create a new request on the website.',
];
const rows: Record<string, string> = {
  ru: 'Вход в Daymerit|Сайт|Время запроса|Примерное местоположение по IP|IP|Сеть|Устройство и браузер|Платформа|Часовой пояс браузера|Часовой пояс сети|Язык|Экран|Недоступно|Эти данные переданы браузером. Подтвердите вход, только если вы создали этот запрос. Ссылка действует 10 минут.|Подтвердить вход|Отклонить|Вход подтверждён. Вернитесь в браузер.|Вход отклонён.|Этот вход уже подтверждён.|Этот вход отклонён.|Пишите, что хотите зафиксировать. Я подберу правило из бальника и сохраню запись. Можно менять правила, исправлять и удалять записи. Для входа в веб откройте ссылку из браузера.|Не удалось завершить запрос. Выполненные изменения сохранены. Проверьте календарь, прежде чем просить повторить запрос.|Срок запроса входа истёк. Создайте новый запрос на сайте.',
  es: 'Acceso a Daymerit|Sitio|Solicitud|Ubicación aproximada por IP|IP|Red|Dispositivo y navegador|Plataforma|Zona horaria del navegador|Zona horaria de la red|Idioma|Pantalla|No disponible|Estos datos los proporcionó el navegador. Autoriza solo si abriste esta solicitud. El enlace caduca en 10 minutos.|Autorizar acceso|Rechazar|Acceso autorizado. Vuelve al navegador.|Acceso rechazado.|Este acceso ya está autorizado.|Este acceso fue rechazado.|Dime qué quieres registrar. Usaré tu guía de puntos para guardarlo. También puedes cambiar reglas, editar o eliminar registros. Para acceder a la web, abre su enlace de Telegram.|No pude terminar esta solicitud. Los cambios completados están guardados; revisa el calendario antes de pedir que lo intente de nuevo.|Esta solicitud ha caducado. Crea una nueva en la web.',
  pt: 'Acesso ao Daymerit|Site|Pedido|Localização aproximada por IP|IP|Rede|Dispositivo e navegador|Plataforma|Fuso horário do navegador|Fuso horário da rede|Idioma|Ecrã|Indisponível|Estes dados foram fornecidos pelo navegador. Autoriza apenas se abriste este pedido. A ligação expira em 10 minutos.|Autorizar acesso|Recusar|Acesso autorizado. Volta ao navegador.|Acesso recusado.|Este acesso já foi autorizado.|Este acesso foi recusado.|Diz-me o que queres registar. Vou usar o teu guia de pontos para guardar a atividade. Também podes alterar regras, editar ou remover registos. Para entrar na web, abre a ligação do Telegram.|Não consegui concluir o pedido. As alterações concluídas estão guardadas; verifica o calendário antes de pedir para tentar novamente.|Este pedido expirou. Cria um novo pedido no site.',
  fr: 'Connexion à Daymerit|Site|Demande|Localisation approximative par IP|IP|Réseau|Appareil et navigateur|Plateforme|Fuseau horaire du navigateur|Fuseau horaire du réseau|Langue|Écran|Indisponible|Ces informations viennent du navigateur. Autorisez uniquement si vous avez ouvert cette demande. Le lien expire dans 10 minutes.|Autoriser la connexion|Refuser|Connexion autorisée. Retournez au navigateur.|Connexion refusée.|Cette connexion a déjà été autorisée.|Cette connexion a été refusée.|Dites-moi ce que vous souhaitez enregistrer. J’utiliserai votre barème pour le sauvegarder. Vous pouvez aussi modifier les règles et les activités, ou supprimer des activités. Pour accéder au site, ouvrez son lien Telegram.|Je n’ai pas pu terminer cette demande. Les modifications effectuées sont enregistrées ; vérifiez le calendrier avant de demander une nouvelle tentative.|Cette demande a expiré. Créez une nouvelle demande sur le site.',
  de: 'Bei Daymerit anmelden|Website|Anfrage|Ungefährer IP-Standort|IP|Netzwerk|Gerät und Browser|Plattform|Browser-Zeitzone|Netzwerk-Zeitzone|Sprache|Bildschirm|Nicht verfügbar|Diese Angaben stammen vom Browser. Bestätige nur, wenn du diese Anfrage geöffnet hast. Der Link läuft nach 10 Minuten ab.|Anmeldung bestätigen|Ablehnen|Anmeldung bestätigt. Kehre zum Browser zurück.|Anmeldung abgelehnt.|Diese Anmeldung wurde bereits bestätigt.|Diese Anmeldung wurde abgelehnt.|Sag mir, was du erfassen möchtest. Ich verwende deine Punkteregeln zum Speichern. Du kannst auch Regeln ändern und Einträge bearbeiten oder entfernen. Öffne zum Anmelden den Telegram-Link der Website.|Ich konnte die Anfrage nicht abschließen. Bereits ausgeführte Änderungen sind gespeichert. Prüfe den Kalender, bevor du um einen neuen Versuch bittest.|Diese Anfrage ist abgelaufen. Erstelle eine neue Anfrage auf der Website.',
  it: 'Accesso a Daymerit|Sito|Richiesta|Posizione IP approssimativa|IP|Rete|Dispositivo e browser|Piattaforma|Fuso orario del browser|Fuso orario della rete|Lingua|Schermo|Non disponibile|Questi dati provengono dal browser. Autorizza solo se hai aperto questa richiesta. Il link scade tra 10 minuti.|Autorizza accesso|Rifiuta|Accesso autorizzato. Torna al browser.|Accesso rifiutato.|Questo accesso è già stato autorizzato.|Questo accesso è stato rifiutato.|Dimmi cosa vuoi registrare. Userò la tua guida ai punti per salvarlo. Puoi anche cambiare le regole, modificare o rimuovere attività. Per accedere al sito, apri il suo link Telegram.|Non sono riuscito a completare la richiesta. Le modifiche completate sono salvate; controlla il calendario prima di chiedere di riprovare.|Questa richiesta è scaduta. Creane una nuova sul sito.',
  uk: 'Вхід до Daymerit|Сайт|Час запиту|Приблизне місцезнаходження за IP|IP|Мережа|Пристрій і браузер|Платформа|Часовий пояс браузера|Часовий пояс мережі|Мова|Екран|Недоступно|Ці дані надані браузером. Підтвердьте вхід, лише якщо ви створили цей запит. Посилання діє 10 хвилин.|Підтвердити вхід|Відхилити|Вхід підтверджено. Поверніться до браузера.|Вхід відхилено.|Цей вхід уже підтверджено.|Цей вхід відхилено.|Пишіть, що хочете зафіксувати. Я застосую ваші правила та збережу запис. Також можна змінювати правила, редагувати й видаляти записи. Для входу на сайт відкрийте його посилання Telegram.|Не вдалося завершити запит. Виконані зміни збережено. Перевірте календар, перш ніж просити повторити запит.|Термін запиту входу минув. Створіть новий запит на сайті.',
  ja: 'Daymeritへのログイン|サイト|申請日時|IPによるおおよその位置|IP|ネットワーク|端末とブラウザー|プラットフォーム|ブラウザーのタイムゾーン|ネットワークのタイムゾーン|言語|画面|不明|これらはブラウザーから提供された情報です。ご自身で申請した場合のみ承認してください。リンクは10分で失効します。|ログインを承認|拒否|ログインを承認しました。ブラウザーに戻ってください。|ログインを拒否しました。|このログインは承認済みです。|このログインは拒否されました。|記録したいことを教えてください。スコアガイドを使って保存します。ルールの変更や記録の編集・削除もできます。サイトへのログインには、サイトのTelegramリンクを開いてください。|処理を完了できませんでした。完了した変更は保存されています。再試行を依頼する前にカレンダーを確認してください。|ログイン申請が期限切れです。サイトで新しく申請してください。',
  zh: '登录Daymerit|网站|申请时间|IP大致位置|IP|网络|设备与浏览器|平台|浏览器时区|网络时区|语言|屏幕|不可用|这些信息由浏览器提供。仅在您自己发起申请时批准。链接将在10分钟后过期。|批准登录|拒绝|登录已批准，请返回浏览器。|登录已拒绝。|此登录已获批准。|此登录已被拒绝。|告诉我您想记录什么，我会根据您的评分指南保存。您也可以修改规则、编辑或删除记录。要登录网站，请打开网站提供的Telegram链接。|未能完成此请求。已完成的更改已保存，请先检查日历再要求重试。|此登录申请已过期，请在网站重新申请。',
};
for (const [code, row] of Object.entries(rows))
  if (row.split('|').length !== en.length) throw Error('Incomplete bot language: ' + code);
export const botText = (code: unknown, index: number) =>
  (rows[languageCode(code)]?.split('|') || en)[index] || '';

const linkTitles: Record<string, string> = {
  en: 'Link Telegram to Daymerit',
  ru: 'Привязать Telegram к Daymerit',
  es: 'Vincular Telegram a Daymerit',
  pt: 'Associar Telegram ao Daymerit',
  fr: 'Associer Telegram à Daymerit',
  de: 'Telegram mit Daymerit verknüpfen',
  it: 'Collega Telegram a Daymerit',
  uk: 'Прив’язати Telegram до Daymerit',
  ja: 'TelegramをDaymeritに連携',
  zh: '将Telegram关联到Daymerit',
};
export const telegramLinkTitle = (code: unknown) =>
  linkTitles[languageCode(code)] || linkTitles.en || '';

export function scopeReply(language: string): string {
  const rows: Record<string, string> = {
    en: 'I can help with Daymerit activities, points, your scoring guide, and account setup. What would you like to record or change?',
    ru: 'Я помогаю с событиями Daymerit, баллами, бальником и настройкой аккаунта. Что записать или изменить?',
    es: 'Puedo ayudarte con actividades, puntos, reglas y tu cuenta de Daymerit. ¿Qué quieres registrar o cambiar?',
    pt: 'Posso ajudar com atividades, pontos, regras e a conta do Daymerit. O que queres registar ou alterar?',
    fr: 'Je peux aider avec les activités, les points, le barème et votre compte Daymerit. Que souhaitez-vous enregistrer ou modifier ?',
    de: 'Ich helfe bei Daymerit-Aktivitäten, Punkten, Regeln und der Kontoeinrichtung. Was möchtest du erfassen oder ändern?',
    it: 'Posso aiutarti con attività, punti, regole e account Daymerit. Cosa vuoi registrare o cambiare?',
    uk: 'Я допомагаю з подіями Daymerit, балами, правилами та налаштуванням акаунта. Що записати чи змінити?',
    ja: 'Daymeritの活動、ポイント、スコアガイド、アカウント設定をお手伝いします。何を記録または変更しますか？',
    zh: '我可以帮助管理Daymerit活动、积分、评分指南和账户。您想记录或修改什么？',
  };
  const names: Record<string, string> = {
    english: 'en',
    russian: 'ru',
    spanish: 'es',
    portuguese: 'pt',
    french: 'fr',
    german: 'de',
    italian: 'it',
    ukrainian: 'uk',
    japanese: 'ja',
    chinese: 'zh',
  };
  return rows[names[language.toLowerCase()] || language.toLowerCase().slice(0, 2)] || rows.en || '';
}

const linkConsent: Record<string, string> = {
  en: 'Email gaining access: {email}\nApproving lets this email and its password access your calendar. Approve only if you started this link request.',
  ru: 'Почта, которая получит доступ: {email}\nПодтверждение даст этой почте и её паролю доступ к вашему календарю. Подтверждайте, только если вы сами начали привязку.',
  es: 'Correo que obtendrá acceso: {email}\nAl aprobar, este correo y su contraseña podrán acceder a tu calendario. Aprueba solo si tú has iniciado esta vinculación.',
  fr: 'Adresse e-mail qui obtiendra l’accès : {email}\nEn approuvant, vous autorisez cette adresse et son mot de passe à accéder à votre calendrier. N’approuvez que si vous avez demandé cette association.',
  pt: 'Email que terá acesso: {email}\nAo aprovares, permites que este email e a respetiva palavra-passe acedam ao teu calendário. Aprova apenas se iniciaste esta associação.',
  de: 'E-Mail-Adresse, die Zugriff erhält: {email}\nMit der Bestätigung erhalten diese E-Mail-Adresse und ihr Passwort Zugriff auf deinen Kalender. Bestätige nur, wenn du diese Verknüpfung selbst angefordert hast.',
  it: 'Email che otterrà accesso: {email}\nApprovando, consenti a questa email e alla sua password di accedere al tuo calendario. Approva solo se hai avviato tu questo collegamento.',
  uk: 'Пошта, яка отримає доступ: {email}\nПідтвердження надасть цій пошті та її паролю доступ до вашого календаря. Підтверджуйте, лише якщо ви самі почали прив’язування.',
  ja: 'アクセス権を得るメールアドレス：{email}\n承認すると、このメールアドレスとパスワードでカレンダーにアクセスできるようになります。ご自身で連携を申請した場合のみ承認してください。',
  zh: '将获得访问权限的邮箱：{email}\n批准后，此邮箱及其密码即可访问您的日历。仅在您本人发起此关联请求时批准。',
};
export const telegramLinkConsent = (language: unknown, email: string) =>
  (linkConsent[languageCode(language)] || linkConsent.en!).replace('{email}', () => email);
