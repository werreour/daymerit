import { identityCopy } from '../auth/identity-copy.js';
import { HttpError } from '../../../shared/errors.js';
import {
  createFixedCatalogTranslator,
  type TranslationResources,
} from '../../../shared/i18n/engine.js';
import { normalizeLanguageOrName } from '../../../shared/i18n/languages.js';
import { languageCode } from '../../models/users.js';

export type BotMessageKey =
  | 'signInTitle'
  | 'siteLabel'
  | 'requestedAtLabel'
  | 'locationLabel'
  | 'ipLabel'
  | 'networkLabel'
  | 'deviceLabel'
  | 'platformLabel'
  | 'browserTimezoneLabel'
  | 'networkTimezoneLabel'
  | 'languageLabel'
  | 'screenLabel'
  | 'unavailable'
  | 'signInWarning'
  | 'approveSignIn'
  | 'declineSignIn'
  | 'signInApproved'
  | 'signInDeclined'
  | 'signInAlreadyApproved'
  | 'signInAlreadyDeclined'
  | 'agreement'
  | 'acceptTerms'
  | 'activityHelp'
  | 'requestFailed'
  | 'rateLimited'
  | 'signInExpired';

export type BotLinkMessageKey =
  | 'linkTitle'
  | 'linkConsent'
  | 'linkWarning'
  | 'approveLink'
  | 'linkApproved'
  | 'linkDeclined'
  | 'linkAlreadyApproved'
  | 'linkAlreadyDeclined'
  | 'linkExpired'
  | 'authRequestExpired';

export type BotAuthErrorKey =
  | 'telegramAlreadyHasCalendar'
  | 'disconnectCurrentTelegramFirst'
  | 'linkAccountChanged'
  | 'requestDifferentTelegramAccount'
  | 'decisionAlreadyFinal'
  | 'authRequestInvalid';

type BotResourceKey = BotMessageKey | BotLinkMessageKey | BotAuthErrorKey | 'scopeReply';

export type TelegramAuthPurpose = 'login' | 'link';

export interface TelegramAuthCopy {
  title: string;
  warning: string;
  approveButton: string;
  declineButton: string;
  approved: string;
  declined: string;
  alreadyApproved: string;
  alreadyDeclined: string;
  expired: string;
}

const catalogs: TranslationResources<BotResourceKey> = {
  en: {
    signInTitle: 'Sign in to Daymerit',
    siteLabel: 'Site',
    requestedAtLabel: 'Requested',
    locationLabel: 'Approximate IP location',
    ipLabel: 'IP',
    networkLabel: 'Network',
    deviceLabel: 'Device and browser',
    platformLabel: 'Platform',
    browserTimezoneLabel: 'Browser timezone',
    networkTimezoneLabel: 'Network timezone',
    languageLabel: 'Language',
    screenLabel: 'Screen',
    unavailable: 'Unavailable',
    signInWarning:
      'These details were provided by the browser. Approve only if you opened this request. The link expires in 10 minutes.',
    approveSignIn: 'Approve sign-in',
    declineSignIn: 'Decline',
    signInApproved: 'Sign-in approved. Return to your browser.',
    signInDeclined: 'Sign-in declined.',
    signInAlreadyApproved: 'This sign-in has already been approved.',
    signInAlreadyDeclined: 'This sign-in was declined.',
    agreement:
      'To create your Daymerit account, read the Terms of use and Privacy notice. Tap below to agree to the Terms and confirm you have read the Privacy notice. Then send the activity you want to record.',
    acceptTerms: 'I agree and have read the notice',
    activityHelp:
      'Tell me what you want to record. I will use your scoring guide to save it. You can also change scoring rules, and edit or remove entries. To sign in to the website, open its Telegram link.',
    requestFailed:
      'I could not finish this request. Any completed changes are saved; please check the calendar before asking me to retry.',
    rateLimited: 'Too many messages right now. Please wait a minute and try again.',
    signInExpired: 'This sign-in request has expired. Create a new request on the website.',
    linkTitle: 'Link Telegram to Daymerit',
    scopeReply:
      'I can help with Daymerit activities, points, your scoring guide and account setup. What would you like to record or change?',
    linkConsent:
      'Email gaining access: {email}\nApproving lets this email and its password access your calendar. Approve only if you started this link request.',
    linkWarning: 'This link expires in 10 minutes.',
    approveLink: 'Approve link',
    linkApproved: 'Telegram linked. Return to your browser.',
    linkDeclined: 'Linking declined.',
    linkAlreadyApproved: 'This link request has already been approved.',
    linkAlreadyDeclined: 'This link request was declined.',
    linkExpired: 'This link request has expired. Start linking again in Connections.',
    authRequestExpired: 'This request has expired. Create a new request on the website.',
    telegramAlreadyHasCalendar:
      'This Telegram account already has a calendar. Sign in with Telegram and add email in Settings; existing calendars are not merged.',
    disconnectCurrentTelegramFirst: 'Disconnect your current Telegram account first.',
    linkAccountChanged: 'The account changed. Start linking again.',
    requestDifferentTelegramAccount: 'This request belongs to a different Telegram account.',
    decisionAlreadyFinal: 'The decision is already final or this request is unavailable.',
    authRequestInvalid:
      'This request is invalid or unavailable. Create a new request on the website.',
  },
  zh: {
    signInTitle: '登录Daymerit',
    siteLabel: '网站',
    requestedAtLabel: '请求时间',
    locationLabel: 'IP大致位置',
    ipLabel: 'IP',
    networkLabel: '网络',
    deviceLabel: '设备与浏览器',
    platformLabel: '平台',
    browserTimezoneLabel: '浏览器时区',
    networkTimezoneLabel: '网络时区',
    languageLabel: '语言',
    screenLabel: '屏幕',
    unavailable: '未知',
    signInWarning: '这些信息由浏览器提供。仅在您本人发起此请求时批准。链接将在10分钟后过期。',
    approveSignIn: '批准登录',
    declineSignIn: '拒绝',
    signInApproved: '登录已批准，请返回浏览器。',
    signInDeclined: '登录已拒绝。',
    signInAlreadyApproved: '此登录已获批准。',
    signInAlreadyDeclined: '此登录已被拒绝。',
    agreement:
      '创建 Daymerit 账户前，请阅读使用条款和隐私声明。点击下方按钮即表示您同意使用条款并确认已阅读隐私声明。之后请发送您想记录的活动。',
    acceptTerms: '同意条款并确认已阅读声明',
    activityHelp:
      '告诉我您想记录什么，我会根据您的评分指南保存。您也可以修改规则、编辑或删除记录。要登录网站，请打开网站提供的Telegram链接。',
    requestFailed: '未能完成此请求。已完成的更改已保存，请先检查日历再要求重试。',
    rateLimited: '消息发送过于频繁，请稍等一分钟后再试。',
    signInExpired: '此登录请求已过期，请在网站重新发起请求。',
    linkTitle: '将Telegram关联到Daymerit',
    scopeReply: '我可以帮助管理Daymerit活动、积分、评分指南和账户设置。您想记录或修改什么？',
    linkConsent:
      '将获得访问权限的邮箱：{email}\n批准后，此邮箱及其密码即可访问您的日历。仅在您本人发起此关联请求时批准。',
    linkWarning: '此链接将在10分钟后过期。',
    approveLink: '批准关联',
    linkApproved: 'Telegram已关联，请返回浏览器。',
    linkDeclined: '关联已拒绝。',
    linkAlreadyApproved: '此关联请求已获批准。',
    linkAlreadyDeclined: '此关联请求已被拒绝。',
    linkExpired: '此关联请求已过期，请在连接中重新开始关联。',
    authRequestExpired: '此请求已过期，请在网站重新发起请求。',
    telegramAlreadyHasCalendar:
      '此Telegram账户已有日历。请使用Telegram登录并在设置中添加邮箱；现有日历不会合并。',
    disconnectCurrentTelegramFirst: '请先断开当前关联的Telegram账户。',
    linkAccountChanged: '账户已更改，请重新开始关联。',
    requestDifferentTelegramAccount: '此请求属于另一个Telegram账户。',
    decisionAlreadyFinal: '此决定已最终生效，或该请求已不可用。',
    authRequestInvalid: '此请求无效或不可用，请在网站重新发起请求。',
  },
  es: {
    signInTitle: 'Acceso a Daymerit',
    siteLabel: 'Sitio',
    requestedAtLabel: 'Solicitud',
    locationLabel: 'Ubicación aproximada por IP',
    ipLabel: 'IP',
    networkLabel: 'Red',
    deviceLabel: 'Dispositivo y navegador',
    platformLabel: 'Plataforma',
    browserTimezoneLabel: 'Zona horaria del navegador',
    networkTimezoneLabel: 'Zona horaria de la red',
    languageLabel: 'Idioma',
    screenLabel: 'Pantalla',
    unavailable: 'No disponible',
    signInWarning:
      'Estos datos los proporcionó el navegador. Autoriza solo si abriste esta solicitud. El enlace caduca en 10 minutos.',
    approveSignIn: 'Autorizar acceso',
    declineSignIn: 'Rechazar',
    signInApproved: 'Acceso autorizado. Vuelve al navegador.',
    signInDeclined: 'Acceso rechazado.',
    signInAlreadyApproved: 'Este acceso ya está autorizado.',
    signInAlreadyDeclined: 'Este acceso fue rechazado.',
    agreement:
      'Para crear tu cuenta de Daymerit, lee las condiciones de uso y el aviso de privacidad. Pulsa el botón para aceptar las condiciones y confirmar que has leído el aviso. Después, envía la actividad que quieras registrar.',
    acceptTerms: 'Acepto y he leído el aviso',
    activityHelp:
      'Dime qué quieres registrar. Usaré tu guía de puntos para guardarlo. También puedes cambiar reglas, editar o eliminar registros. Para acceder a la web, abre su enlace de Telegram.',
    requestFailed:
      'No pude terminar esta solicitud. Los cambios completados están guardados; revisa el calendario antes de pedir que lo intente de nuevo.',
    rateLimited: 'Demasiados mensajes seguidos. Espera un minuto e inténtalo de nuevo.',
    signInExpired: 'Esta solicitud ha caducado. Crea una nueva en la web.',
    linkTitle: 'Vincular Telegram a Daymerit',
    scopeReply:
      'Puedo ayudarte con actividades, puntos, reglas y tu cuenta de Daymerit. ¿Qué quieres registrar o cambiar?',
    linkConsent:
      'Correo que obtendrá acceso: {email}\nAl autorizar, este correo y su contraseña podrán acceder a tu calendario. Autoriza solo si has iniciado esta vinculación.',
    linkWarning: 'Este enlace caduca en 10 minutos.',
    approveLink: 'Autorizar vinculación',
    linkApproved: 'Telegram vinculado. Vuelve al navegador.',
    linkDeclined: 'Vinculación rechazada.',
    linkAlreadyApproved: 'Esta vinculación ya está autorizada.',
    linkAlreadyDeclined: 'Esta vinculación fue rechazada.',
    linkExpired:
      'Esta solicitud de vinculación ha caducado. Inicia la vinculación de nuevo en Conexiones.',
    authRequestExpired: 'Esta solicitud ha caducado. Crea una nueva en la web.',
    telegramAlreadyHasCalendar:
      'Esta cuenta de Telegram ya tiene un calendario. Inicia sesión con Telegram y añade tu correo en Ajustes; los calendarios existentes no se combinan.',
    disconnectCurrentTelegramFirst: 'Desconecta primero tu cuenta actual de Telegram.',
    linkAccountChanged: 'La cuenta ha cambiado. Inicia la vinculación de nuevo.',
    requestDifferentTelegramAccount: 'Esta solicitud pertenece a otra cuenta de Telegram.',
    decisionAlreadyFinal: 'La decisión ya es definitiva o esta solicitud no está disponible.',
    authRequestInvalid:
      'Esta solicitud no es válida o no está disponible. Crea una nueva en la web.',
  },
  fr: {
    signInTitle: 'Connexion à Daymerit',
    siteLabel: 'Site',
    requestedAtLabel: 'Demande',
    locationLabel: 'Localisation approximative par IP',
    ipLabel: 'IP',
    networkLabel: 'Réseau',
    deviceLabel: 'Appareil et navigateur',
    platformLabel: 'Plateforme',
    browserTimezoneLabel: 'Fuseau horaire du navigateur',
    networkTimezoneLabel: 'Fuseau horaire du réseau',
    languageLabel: 'Langue',
    screenLabel: 'Écran',
    unavailable: 'Indisponible',
    signInWarning:
      'Ces informations viennent du navigateur. Autorisez uniquement si vous avez ouvert cette demande. Le lien expire dans 10 minutes.',
    approveSignIn: 'Autoriser la connexion',
    declineSignIn: 'Refuser',
    signInApproved: 'Connexion autorisée. Retournez au navigateur.',
    signInDeclined: 'Connexion refusée.',
    signInAlreadyApproved: 'Cette connexion a déjà été autorisée.',
    signInAlreadyDeclined: 'Cette connexion a été refusée.',
    agreement:
      'Pour créer votre compte Daymerit, lisez les conditions d’utilisation et la notice de confidentialité. Appuyez ci-dessous pour accepter les conditions et confirmer avoir lu la notice. Envoyez ensuite l’activité que vous souhaitez enregistrer.',
    acceptTerms: 'J’accepte et j’ai lu la notice',
    activityHelp:
      'Dites-moi ce que vous souhaitez enregistrer. J’utiliserai votre barème pour le sauvegarder. Vous pouvez aussi modifier les règles et les activités, ou supprimer des activités. Pour accéder au site, ouvrez son lien Telegram.',
    requestFailed:
      'Je n’ai pas pu terminer cette demande. Les modifications effectuées sont enregistrées\u202f; vérifiez le calendrier avant de demander une nouvelle tentative.',
    rateLimited: 'Trop de messages à la fois. Attendez une minute et réessayez.',
    signInExpired: 'Cette demande a expiré. Créez une nouvelle demande sur le site.',
    linkTitle: 'Associer Telegram à Daymerit',
    scopeReply:
      'Je peux aider avec les activités, les points, le barème et votre compte Daymerit. Que souhaitez-vous enregistrer ou modifier\u202f?',
    linkConsent:
      'Adresse e-mail qui obtiendra l’accès\u00a0: {email}\nEn autorisant cette demande, vous permettez à cette adresse et à son mot de passe d’accéder à votre calendrier. N’autorisez que si vous avez demandé cette association.',
    linkWarning: 'Ce lien expire dans 10 minutes.',
    approveLink: 'Autoriser l’association',
    linkApproved: 'Telegram associé. Retournez au navigateur.',
    linkDeclined: 'Association refusée.',
    linkAlreadyApproved: 'Cette association a déjà été autorisée.',
    linkAlreadyDeclined: 'Cette association a été refusée.',
    linkExpired:
      'Cette demande d’association a expiré. Recommencez l’association dans les connexions.',
    authRequestExpired: 'Cette demande a expiré. Créez une nouvelle demande sur le site.',
    telegramAlreadyHasCalendar:
      'Ce compte Telegram possède déjà un calendrier. Connectez-vous avec Telegram et ajoutez votre adresse e-mail dans les paramètres\u202f; les calendriers existants ne sont pas fusionnés.',
    disconnectCurrentTelegramFirst: 'Déconnectez d’abord votre compte Telegram actuel.',
    linkAccountChanged: 'Le compte a changé. Recommencez l’association.',
    requestDifferentTelegramAccount: 'Cette demande appartient à un autre compte Telegram.',
    decisionAlreadyFinal: 'Cette décision est déjà définitive ou la demande n’est plus disponible.',
    authRequestInvalid:
      'Cette demande est invalide ou indisponible. Créez une nouvelle demande sur le site.',
  },
  pt: {
    signInTitle: 'Acesso ao Daymerit',
    siteLabel: 'Site',
    requestedAtLabel: 'Pedido',
    locationLabel: 'Localização aproximada por IP',
    ipLabel: 'IP',
    networkLabel: 'Rede',
    deviceLabel: 'Dispositivo e navegador',
    platformLabel: 'Plataforma',
    browserTimezoneLabel: 'Fuso horário do navegador',
    networkTimezoneLabel: 'Fuso horário da rede',
    languageLabel: 'Idioma',
    screenLabel: 'Ecrã',
    unavailable: 'Indisponível',
    signInWarning:
      'Estes dados foram fornecidos pelo navegador. Autoriza apenas se abriste este pedido. A ligação expira em 10 minutos.',
    approveSignIn: 'Autorizar acesso',
    declineSignIn: 'Recusar',
    signInApproved: 'Acesso autorizado. Volta ao navegador.',
    signInDeclined: 'Acesso recusado.',
    signInAlreadyApproved: 'Este acesso já foi autorizado.',
    signInAlreadyDeclined: 'Este acesso foi recusado.',
    agreement:
      'Para criares a tua conta Daymerit, lê os termos de utilização e o aviso de privacidade. Toca abaixo para aceitares os termos e confirmares que leste o aviso. Depois, envia a atividade que queres registar.',
    acceptTerms: 'Aceito os termos e li o aviso',
    activityHelp:
      'Diz-me o que queres registar. Vou usar o teu guia de pontos para guardar a atividade. Também podes alterar regras, editar ou remover registos. Para iniciar sessão no site, abre a ligação de Telegram do site.',
    requestFailed:
      'Não consegui concluir o pedido. As alterações concluídas estão guardadas; verifica o calendário antes de pedir para tentar novamente.',
    rateLimited: 'Demasiadas mensagens seguidas. Espera um minuto e tenta novamente.',
    signInExpired: 'Este pedido expirou. Cria um novo pedido no site.',
    linkTitle: 'Associar Telegram ao Daymerit',
    scopeReply:
      'Posso ajudar com atividades, pontos, regras e a conta do Daymerit. O que queres registar ou alterar?',
    linkConsent:
      'Email que terá acesso: {email}\nAo autorizares, permites que este email e a respetiva palavra-passe acedam ao teu calendário. Autoriza apenas se iniciaste esta associação.',
    linkWarning: 'Esta ligação expira em 10 minutos.',
    approveLink: 'Autorizar associação',
    linkApproved: 'Telegram associado. Volta ao navegador.',
    linkDeclined: 'Associação recusada.',
    linkAlreadyApproved: 'Esta associação já foi autorizada.',
    linkAlreadyDeclined: 'Esta associação foi recusada.',
    linkExpired: 'Este pedido de associação expirou. Inicia a associação novamente nas Ligações.',
    authRequestExpired: 'Este pedido expirou. Cria um novo pedido no site.',
    telegramAlreadyHasCalendar:
      'Esta conta Telegram já tem um calendário. Inicia sessão com o Telegram e adiciona o email nas Definições; os calendários existentes não são combinados.',
    disconnectCurrentTelegramFirst: 'Desliga primeiro a tua conta Telegram atual.',
    linkAccountChanged: 'A conta mudou. Inicia a associação novamente.',
    requestDifferentTelegramAccount: 'Este pedido pertence a outra conta Telegram.',
    decisionAlreadyFinal: 'A decisão já é definitiva ou este pedido deixou de estar disponível.',
    authRequestInvalid: 'Este pedido é inválido ou está indisponível. Cria um novo pedido no site.',
  },
  ru: {
    signInTitle: 'Вход в Daymerit',
    siteLabel: 'Сайт',
    requestedAtLabel: 'Время запроса',
    locationLabel: 'Примерное местоположение по IP',
    ipLabel: 'IP',
    networkLabel: 'Сеть',
    deviceLabel: 'Устройство и браузер',
    platformLabel: 'Платформа',
    browserTimezoneLabel: 'Часовой пояс браузера',
    networkTimezoneLabel: 'Часовой пояс сети',
    languageLabel: 'Язык',
    screenLabel: 'Экран',
    unavailable: 'Недоступно',
    signInWarning:
      'Эти данные переданы браузером. Подтверждайте, только если вы создали этот запрос. Ссылка действует 10 минут.',
    approveSignIn: 'Подтвердить вход',
    declineSignIn: 'Отклонить',
    signInApproved: 'Вход подтверждён. Вернитесь в браузер.',
    signInDeclined: 'Вход отклонён.',
    signInAlreadyApproved: 'Этот вход уже подтверждён.',
    signInAlreadyDeclined: 'Этот вход отклонён.',
    agreement:
      'Чтобы создать аккаунт Daymerit, прочитайте условия использования и политику конфиденциальности. Нажмите кнопку, чтобы принять условия и подтвердить, что вы прочитали политику. Затем напишите, какое занятие хотите записать.',
    acceptTerms: 'Принимаю условия, политика прочитана',
    activityHelp:
      'Пишите, что хотите зафиксировать. Я подберу правило оценки и сохраню запись. Можно менять правила, исправлять и удалять записи. Для входа на сайт откройте ссылку Telegram на сайте.',
    requestFailed:
      'Не удалось завершить запрос. Выполненные изменения сохранены. Проверьте календарь, прежде чем просить повторить запрос.',
    rateLimited: 'Слишком много сообщений подряд. Подождите минуту и попробуйте снова.',
    signInExpired: 'Срок действия запроса на вход истёк. Создайте новый запрос на сайте.',
    linkTitle: 'Привязать Telegram к Daymerit',
    scopeReply:
      'Я помогаю с событиями Daymerit, баллами, правилами оценки и настройкой аккаунта. Что записать или изменить?',
    linkConsent:
      'Почта, которая получит доступ: {email}\nПодтверждение даст этой почте и её паролю доступ к вашему календарю. Подтверждайте, только если вы сами начали привязку.',
    linkWarning: 'Ссылка действует 10 минут.',
    approveLink: 'Подтвердить привязку',
    linkApproved: 'Telegram привязан. Вернитесь в браузер.',
    linkDeclined: 'Привязка отклонена.',
    linkAlreadyApproved: 'Эта привязка уже подтверждена.',
    linkAlreadyDeclined: 'Эта привязка отклонена.',
    linkExpired: 'Срок действия запроса на привязку истёк. Начните привязку заново в подключениях.',
    authRequestExpired: 'Срок действия этого запроса истёк. Создайте новый запрос на сайте.',
    telegramAlreadyHasCalendar:
      'У этого аккаунта Telegram уже есть календарь. Войдите через Telegram и добавьте почту в настройках — существующие календари не объединяются.',
    disconnectCurrentTelegramFirst: 'Сначала отключите текущий аккаунт Telegram.',
    linkAccountChanged: 'Аккаунт изменился. Начните привязку заново.',
    requestDifferentTelegramAccount: 'Этот запрос принадлежит другому аккаунту Telegram.',
    decisionAlreadyFinal: 'Решение уже принято окончательно или этот запрос больше недоступен.',
    authRequestInvalid:
      'Этот запрос недействителен или недоступен. Создайте новый запрос на сайте.',
  },
  de: {
    signInTitle: 'Bei Daymerit anmelden',
    siteLabel: 'Website',
    requestedAtLabel: 'Anfrage',
    locationLabel: 'Ungefährer IP-Standort',
    ipLabel: 'IP',
    networkLabel: 'Netzwerk',
    deviceLabel: 'Gerät und Browser',
    platformLabel: 'Plattform',
    browserTimezoneLabel: 'Browser-Zeitzone',
    networkTimezoneLabel: 'Netzwerk-Zeitzone',
    languageLabel: 'Sprache',
    screenLabel: 'Bildschirm',
    unavailable: 'Nicht verfügbar',
    signInWarning:
      'Diese Angaben stammen vom Browser. Bestätige nur, wenn du diese Anfrage geöffnet hast. Der Link läuft nach 10 Minuten ab.',
    approveSignIn: 'Anmeldung bestätigen',
    declineSignIn: 'Ablehnen',
    signInApproved: 'Anmeldung bestätigt. Kehre zum Browser zurück.',
    signInDeclined: 'Anmeldung abgelehnt.',
    signInAlreadyApproved: 'Diese Anmeldung wurde bereits bestätigt.',
    signInAlreadyDeclined: 'Diese Anmeldung wurde abgelehnt.',
    agreement:
      'Lies die Nutzungsbedingungen und die Datenschutzhinweise, um dein Daymerit-Konto zu erstellen. Tippe unten, um den Bedingungen zuzustimmen und zu bestätigen, dass du die Hinweise gelesen hast. Sende dann die Aktivität, die du eintragen möchtest.',
    acceptTerms: 'Ich stimme zu und habe die Hinweise gelesen',
    activityHelp:
      'Sag mir, was du erfassen möchtest. Ich verwende deine Punkteregeln zum Speichern. Du kannst auch Regeln ändern und Einträge bearbeiten oder entfernen. Öffne zum Anmelden den Telegram-Link der Website.',
    requestFailed:
      'Ich konnte die Anfrage nicht abschließen. Bereits ausgeführte Änderungen sind gespeichert. Prüfe den Kalender, bevor du um einen neuen Versuch bittest.',
    rateLimited: 'Zu viele Nachrichten auf einmal. Bitte warte eine Minute und versuche es erneut.',
    signInExpired: 'Diese Anfrage ist abgelaufen. Erstelle eine neue Anfrage auf der Website.',
    linkTitle: 'Telegram mit Daymerit verknüpfen',
    scopeReply:
      'Ich helfe bei Daymerit-Aktivitäten, Punkten, Regeln und der Kontoeinrichtung. Was möchtest du erfassen oder ändern?',
    linkConsent:
      'E-Mail-Adresse, die Zugriff erhält: {email}\nMit der Bestätigung erhalten diese E-Mail-Adresse und ihr Passwort Zugriff auf deinen Kalender. Bestätige nur, wenn du diese Verknüpfung selbst angefordert hast.',
    linkWarning: 'Dieser Link läuft nach 10 Minuten ab.',
    approveLink: 'Verknüpfung bestätigen',
    linkApproved: 'Telegram verknüpft. Kehre zum Browser zurück.',
    linkDeclined: 'Verknüpfung abgelehnt.',
    linkAlreadyApproved: 'Diese Verknüpfung wurde bereits bestätigt.',
    linkAlreadyDeclined: 'Diese Verknüpfung wurde abgelehnt.',
    linkExpired:
      'Diese Verknüpfungsanfrage ist abgelaufen. Starte die Verknüpfung in den Verbindungen erneut.',
    authRequestExpired: 'Diese Anfrage ist abgelaufen. Erstelle eine neue Anfrage auf der Website.',
    telegramAlreadyHasCalendar:
      'Dieses Telegram-Konto hat bereits einen Kalender. Melde dich mit Telegram an und füge deine E-Mail-Adresse in den Einstellungen hinzu; bestehende Kalender werden nicht zusammengeführt.',
    disconnectCurrentTelegramFirst: 'Trenne zuerst dein aktuelles Telegram-Konto.',
    linkAccountChanged: 'Das Konto hat sich geändert. Starte die Verknüpfung erneut.',
    requestDifferentTelegramAccount: 'Diese Anfrage gehört zu einem anderen Telegram-Konto.',
    decisionAlreadyFinal:
      'Die Entscheidung ist bereits endgültig oder diese Anfrage ist nicht mehr verfügbar.',
    authRequestInvalid:
      'Diese Anfrage ist ungültig oder nicht verfügbar. Erstelle eine neue Anfrage auf der Website.',
  },
  ja: {
    signInTitle: 'Daymeritへのログイン',
    siteLabel: 'サイト',
    requestedAtLabel: 'リクエスト日時',
    locationLabel: 'IPによるおおよその位置',
    ipLabel: 'IP',
    networkLabel: 'ネットワーク',
    deviceLabel: '端末とブラウザー',
    platformLabel: 'プラットフォーム',
    browserTimezoneLabel: 'ブラウザーのタイムゾーン',
    networkTimezoneLabel: 'ネットワークのタイムゾーン',
    languageLabel: '言語',
    screenLabel: '画面',
    unavailable: '不明',
    signInWarning:
      'これらはブラウザーから提供された情報です。ご自身でこのリクエストを開始した場合のみ承認してください。リンクは10分で失効します。',
    approveSignIn: 'ログインを承認',
    declineSignIn: '拒否',
    signInApproved: 'ログインを承認しました。ブラウザーに戻ってください。',
    signInDeclined: 'ログインを拒否しました。',
    signInAlreadyApproved: 'このログインは承認済みです。',
    signInAlreadyDeclined: 'このログインは拒否されました。',
    agreement:
      'Daymerit のアカウントを作成するには、利用規約とプライバシー通知をお読みください。下のボタンを押すと、利用規約に同意し、通知を読んだことを確認できます。その後、記録したい活動を送信してください。',
    acceptTerms: '規約に同意し、通知を読みました',
    activityHelp:
      '記録したいことを教えてください。スコアガイドを使って保存します。ルールの変更や記録の編集・削除もできます。サイトへのログインには、サイトのTelegramリンクを開いてください。',
    requestFailed:
      '処理を完了できませんでした。完了した変更は保存されています。再試行を依頼する前にカレンダーを確認してください。',
    rateLimited: 'メッセージが多すぎます。1分ほど待ってからもう一度お試しください。',
    signInExpired:
      'このログインリクエストの有効期限が切れました。サイトで新しいリクエストを作成してください。',
    linkTitle: 'TelegramをDaymeritに連携',
    scopeReply:
      'Daymeritの活動、ポイント、スコアガイド、アカウント設定をお手伝いします。何を記録または変更しますか？',
    linkConsent:
      'アクセス権限を付与するメールアドレス：{email}\n承認すると、このメールアドレスとパスワードでカレンダーにアクセスできるようになります。ご自身でこの連携リクエストを開始した場合のみ承認してください。',
    linkWarning: 'このリンクは10分で失効します。',
    approveLink: '連携を承認',
    linkApproved: 'Telegramを連携しました。ブラウザーに戻ってください。',
    linkDeclined: '連携を拒否しました。',
    linkAlreadyApproved: 'この連携は承認済みです。',
    linkAlreadyDeclined: 'この連携は拒否されました。',
    linkExpired: 'この連携リクエストの有効期限が切れました。接続から連携をやり直してください。',
    authRequestExpired:
      'このリクエストの有効期限が切れました。サイトで新しいリクエストを作成してください。',
    telegramAlreadyHasCalendar:
      'このTelegramアカウントにはすでにカレンダーがあります。Telegramでログインして設定からメールアドレスを追加してください。既存のカレンダーは統合されません。',
    disconnectCurrentTelegramFirst: 'まず現在のTelegramアカウントの連携を解除してください。',
    linkAccountChanged: 'アカウントが変更されました。連携をやり直してください。',
    requestDifferentTelegramAccount: 'このリクエストは別のTelegramアカウントのものです。',
    decisionAlreadyFinal: 'すでに確定済みか、このリクエストは利用できません。',
    authRequestInvalid:
      'このリクエストは無効か利用できません。サイトで新しいリクエストを作成してください。',
  },
  it: {
    signInTitle: 'Accesso a Daymerit',
    siteLabel: 'Sito',
    requestedAtLabel: 'Richiesta',
    locationLabel: 'Posizione IP approssimativa',
    ipLabel: 'IP',
    networkLabel: 'Rete',
    deviceLabel: 'Dispositivo e browser',
    platformLabel: 'Piattaforma',
    browserTimezoneLabel: 'Fuso orario del browser',
    networkTimezoneLabel: 'Fuso orario della rete',
    languageLabel: 'Lingua',
    screenLabel: 'Schermo',
    unavailable: 'Non disponibile',
    signInWarning:
      'Questi dati provengono dal browser. Autorizza solo se hai aperto questa richiesta. Il link scade tra 10 minuti.',
    approveSignIn: 'Autorizza accesso',
    declineSignIn: 'Rifiuta',
    signInApproved: 'Accesso autorizzato. Torna al browser.',
    signInDeclined: 'Accesso rifiutato.',
    signInAlreadyApproved: 'Questo accesso è già stato autorizzato.',
    signInAlreadyDeclined: 'Questo accesso è stato rifiutato.',
    agreement:
      'Per creare il tuo account Daymerit, leggi i termini di utilizzo e l’informativa sulla privacy. Tocca qui sotto per accettare i termini e confermare di aver letto l’informativa. Poi invia l’attività che vuoi registrare.',
    acceptTerms: 'Accetto e ho letto l’informativa',
    activityHelp:
      'Dimmi cosa vuoi registrare. Userò la tua guida ai punti per salvarlo. Puoi anche cambiare le regole, modificare o rimuovere attività. Per accedere al sito, apri il suo link Telegram.',
    requestFailed:
      'Non sono riuscito a completare la richiesta. Le modifiche completate sono salvate; controlla il calendario prima di chiedere di riprovare.',
    rateLimited: 'Troppi messaggi in questo momento. Attendi un minuto e riprova.',
    signInExpired: 'Questa richiesta è scaduta. Creane una nuova sul sito.',
    linkTitle: 'Collega Telegram a Daymerit',
    scopeReply:
      'Posso aiutarti con attività, punti, regole e account Daymerit. Cosa vuoi registrare o cambiare?',
    linkConsent:
      'Email che otterrà l’accesso: {email}\nAutorizzando, consenti a questa email e alla sua password di accedere al tuo calendario. Autorizza solo se hai avviato tu questo collegamento.',
    linkWarning: 'Questo link scade tra 10 minuti.',
    approveLink: 'Autorizza collegamento',
    linkApproved: 'Telegram collegato. Torna al browser.',
    linkDeclined: 'Collegamento rifiutato.',
    linkAlreadyApproved: 'Questo collegamento è già stato autorizzato.',
    linkAlreadyDeclined: 'Questo collegamento è stato rifiutato.',
    linkExpired:
      'Questa richiesta di collegamento è scaduta. Riavvia il collegamento dalle Connessioni.',
    authRequestExpired: 'Questa richiesta è scaduta. Creane una nuova sul sito.',
    telegramAlreadyHasCalendar:
      'Questo account Telegram ha già un calendario. Accedi con Telegram e aggiungi l’email nelle Impostazioni; i calendari esistenti non vengono uniti.',
    disconnectCurrentTelegramFirst: 'Scollega prima il tuo account Telegram attuale.',
    linkAccountChanged: 'L’account è cambiato. Riavvia il collegamento.',
    requestDifferentTelegramAccount: 'Questa richiesta appartiene a un altro account Telegram.',
    decisionAlreadyFinal: 'La decisione è già definitiva o questa richiesta non è più disponibile.',
    authRequestInvalid:
      'Questa richiesta non è valida o non è disponibile. Creane una nuova sul sito.',
  },
  uk: {
    signInTitle: 'Вхід до Daymerit',
    siteLabel: 'Сайт',
    requestedAtLabel: 'Час запиту',
    locationLabel: 'Приблизне розташування за IP',
    ipLabel: 'IP',
    networkLabel: 'Мережа',
    deviceLabel: 'Пристрій і браузер',
    platformLabel: 'Платформа',
    browserTimezoneLabel: 'Часовий пояс браузера',
    networkTimezoneLabel: 'Часовий пояс мережі',
    languageLabel: 'Мова',
    screenLabel: 'Екран',
    unavailable: 'Недоступно',
    signInWarning:
      'Ці дані надав браузер. Підтверджуйте, лише якщо ви створили цей запит. Посилання діє 10 хвилин.',
    approveSignIn: 'Підтвердити вхід',
    declineSignIn: 'Відхилити',
    signInApproved: 'Вхід підтверджено. Поверніться до браузера.',
    signInDeclined: 'Вхід відхилено.',
    signInAlreadyApproved: 'Цей вхід уже підтверджено.',
    signInAlreadyDeclined: 'Цей вхід відхилено.',
    agreement:
      'Щоб створити обліковий запис Daymerit, прочитайте умови використання та політику конфіденційності. Натисніть кнопку, щоб прийняти умови й підтвердити, що ви прочитали політику. Потім напишіть, яке заняття хочете записати.',
    acceptTerms: 'Приймаю умови, політику прочитано',
    activityHelp:
      'Пишіть, що хочете зафіксувати. Я застосую ваш довідник балів і збережу запис. Також можна змінювати правила, редагувати й видаляти записи. Для входу на сайт відкрийте його посилання для Telegram.',
    requestFailed:
      'Не вдалося завершити запит. Виконані зміни збережено. Перевірте календар, перш ніж просити повторити запит.',
    rateLimited: 'Забагато повідомлень поспіль. Зачекайте хвилину й спробуйте ще раз.',
    signInExpired: 'Термін дії запиту на вхід минув. Створіть новий запит на сайті.',
    linkTitle: 'Прив’язати Telegram до Daymerit',
    scopeReply:
      'Я допомагаю з подіями Daymerit, балами, довідником балів і налаштуванням акаунта. Що записати чи змінити?',
    linkConsent:
      'Пошта, яка отримає доступ: {email}\nПідтвердження надасть цій пошті та її паролю доступ до вашого календаря. Підтверджуйте, лише якщо ви самі почали прив’язування.',
    linkWarning: 'Посилання діє 10 хвилин.',
    approveLink: 'Підтвердити прив’язування',
    linkApproved: 'Telegram прив’язано. Поверніться до браузера.',
    linkDeclined: 'Прив’язування відхилено.',
    linkAlreadyApproved: 'Це прив’язування вже підтверджено.',
    linkAlreadyDeclined: 'Це прив’язування відхилено.',
    linkExpired:
      'Термін дії запиту на прив’язування минув. Почніть прив’язування знову в підключеннях.',
    authRequestExpired: 'Термін дії цього запиту минув. Створіть новий запит на сайті.',
    telegramAlreadyHasCalendar:
      'У цього акаунта Telegram уже є календар. Увійдіть через Telegram і додайте пошту в налаштуваннях — наявні календарі не об’єднуються.',
    disconnectCurrentTelegramFirst: 'Спочатку відключіть поточний акаунт Telegram.',
    linkAccountChanged: 'Акаунт змінився. Почніть прив’язування знову.',
    requestDifferentTelegramAccount: 'Цей запит належить іншому акаунту Telegram.',
    decisionAlreadyFinal: 'Рішення вже остаточне або цей запит більше недоступний.',
    authRequestInvalid: 'Цей запит недійсний або недоступний. Створіть новий запит на сайті.',
  },
};

const KNOWN_AUTH_ERROR_KEYS: Readonly<Record<string, BotAuthErrorKey | 'authRequestExpired'>> = {
  'This Telegram account already has a calendar. Sign in with Telegram and add email in Settings; existing calendars are not merged.':
    'telegramAlreadyHasCalendar',
  'Disconnect your current Telegram account first.': 'disconnectCurrentTelegramFirst',
  'The account changed. Start linking again.': 'linkAccountChanged',
  'This request belongs to a different Telegram account.': 'requestDifferentTelegramAccount',
  'The decision is already final or this request is unavailable.': 'decisionAlreadyFinal',
  'This sign-in request has expired. Create a new request on the website.': 'authRequestExpired',
  'Invalid linking request.': 'authRequestInvalid',
  'Invalid decision.': 'authRequestInvalid',
  'Invalid Telegram identity.': 'authRequestInvalid',
  'Route not found.': 'authRequestInvalid',
};

const translate = await createFixedCatalogTranslator(catalogs);

export const botText = (code: unknown, key: BotMessageKey): string =>
  translate(languageCode(code), key);

export const telegramLinkTitle = (code: unknown): string =>
  translate(languageCode(code), 'linkTitle');

export function scopeReply(language: string): string {
  return translate(normalizeLanguageOrName(language), 'scopeReply');
}

export const telegramLinkConsent = (language: unknown, email: string): string =>
  translate(languageCode(language), 'linkConsent', { email });

export function normalizeTelegramAuthPurpose(purpose: unknown): TelegramAuthPurpose {
  return purpose === 'link' ? 'link' : 'login';
}

export function telegramAuthCopy(language: unknown, purpose: string = 'login'): TelegramAuthCopy {
  const code = languageCode(language);
  if (purpose === 'reauth' || purpose === 'unlink') {
    const approved = identityCopy(code, 'approved');
    const declined = identityCopy(code, 'declined');
    return {
      title: identityCopy(code, purpose),
      warning: translate(code, 'signInWarning'),
      approveButton: identityCopy(code, 'approve'),
      declineButton: translate(code, 'declineSignIn'),
      approved,
      declined,
      alreadyApproved: approved,
      alreadyDeclined: declined,
      expired: translate(code, 'authRequestExpired'),
    };
  }
  const linking = normalizeTelegramAuthPurpose(purpose) === 'link';
  return {
    title: translate(code, linking ? 'linkTitle' : 'signInTitle'),
    warning: translate(code, linking ? 'linkWarning' : 'signInWarning'),
    approveButton: translate(code, linking ? 'approveLink' : 'approveSignIn'),
    declineButton: translate(code, 'declineSignIn'),
    approved: translate(code, linking ? 'linkApproved' : 'signInApproved'),
    declined: translate(code, linking ? 'linkDeclined' : 'signInDeclined'),
    alreadyApproved: translate(code, linking ? 'linkAlreadyApproved' : 'signInAlreadyApproved'),
    alreadyDeclined: translate(code, linking ? 'linkAlreadyDeclined' : 'signInAlreadyDeclined'),
    expired: translate(code, linking ? 'linkExpired' : 'signInExpired'),
  };
}

export function telegramAuthErrorText(error: unknown, language: unknown, purpose?: string): string {
  const code = languageCode(language);
  const status =
    error instanceof Error && 'status' in error && typeof error.status === 'number'
      ? error.status
      : null;
  if (status === 410) {
    if (purpose === 'link') {
      return translate(code, 'linkExpired');
    }
    if (purpose === 'login') {
      return translate(code, 'signInExpired');
    }
    return translate(code, 'authRequestExpired');
  }
  if (error instanceof HttpError) {
    const message = error.message.trim();
    if (Object.hasOwn(KNOWN_AUTH_ERROR_KEYS, message)) {
      const key = KNOWN_AUTH_ERROR_KEYS[message];
      if (key) {
        return translate(code, key);
      }
    }
  }
  return translate(code, 'requestFailed');
}
