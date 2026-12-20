import { identityCopy } from '../auth/identity-copy.js';
import { HttpError } from '../../../shared/errors.js';
import {
  createFixedCatalogTranslator,
  type TranslationResources,
} from '../../../shared/i18n/engine.js';
import {
  displayLocale,
  localeForLanguage,
  normalizeLanguageOrName,
} from '../../../shared/i18n/languages.js';
import { languageCode } from '../../models/users.js';

export type BotMessageKey =
  | 'signInTitle'
  | 'guideLabel'
  | 'settingsLabel'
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
  | 'acceptTermsShort'
  | 'activityHelp'
  | 'requestTimedOut'
  | 'requestFailed'
  | 'rateLimited'
  | 'signInExpired';

type BotLinkMessageKey =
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
  | 'disconnectMessengerFirst'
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
    guideLabel: 'Scoring guide',
    settingsLabel: 'Settings',
    signInTitle: 'Sign in to Daymerit',
    siteLabel: 'Site',
    requestedAtLabel: 'Requested',
    locationLabel: 'Approximate IP location',
    ipLabel: 'IP',
    networkLabel: 'Network',
    deviceLabel: 'Device and browser',
    platformLabel: 'Platform',
    browserTimezoneLabel: 'Browser time zone',
    networkTimezoneLabel: 'Network time zone',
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
    acceptTermsShort: 'I agree',
    acceptTerms: 'I agree and have read the notice',
    activityHelp:
      'Tell me what you did and I’ll log it using your scoring guide. You can also change scoring rules, edit entries, or remove them. To sign in to the website, open its Telegram link.',
    requestTimedOut:
      'Your request timed out after 120 seconds. Completed changes were saved. Check your calendar and settings before trying again.',
    requestFailed:
      'I couldn’t finish your request. Any completed changes were saved. Check your calendar before asking me to try again.',
    rateLimited: 'Too many messages right now. Please wait a minute and try again.',
    signInExpired: 'This sign-in request has expired. Create a new request on the website.',
    linkTitle: 'Link Telegram to Daymerit',
    scopeReply:
      'I can help with Daymerit activities, points, your scoring guide, and account setup. What would you like to record or change?',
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
      'This Telegram account already has a calendar. Sign in with Telegram and add your email in Settings. Existing calendars won’t be merged.',
    disconnectMessengerFirst: 'Disconnect the account already linked for this messenger first.',
    linkAccountChanged: 'The account changed. Start linking again.',
    requestDifferentTelegramAccount: 'This request belongs to a different Telegram account.',
    decisionAlreadyFinal: 'The decision is already final or this request is unavailable.',
    authRequestInvalid:
      'This request is invalid or unavailable. Create a new request on the website.',
  },
  zh: {
    guideLabel: '评分指南',
    settingsLabel: '设置',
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
    acceptTermsShort: '同意',
    acceptTerms: '同意条款并确认已阅读声明',
    activityHelp:
      '告诉我您想记录什么，我会根据您的评分指南保存。您也可以修改规则、编辑或删除记录。要登录网站，请打开网站提供的Telegram链接。',
    requestTimedOut: '请求在120秒后超时。已完成的更改已保存。请先检查日历和设置，再重试。',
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
    disconnectMessengerFirst: '请先断开此聊天应用中已关联的账户。',
    linkAccountChanged: '账户已更改，请重新开始关联。',
    requestDifferentTelegramAccount: '此请求属于另一个Telegram账户。',
    decisionAlreadyFinal: '此决定已最终生效，或该请求已不可用。',
    authRequestInvalid: '此请求无效或不可用，请在网站重新发起请求。',
  },
  es: {
    guideLabel: 'Guía de puntos',
    settingsLabel: 'Ajustes',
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
    acceptTermsShort: 'Acepto',
    acceptTerms: 'Acepto y he leído el aviso',
    activityHelp:
      'Dime qué quieres registrar. Usaré tu guía de puntos para guardarlo. También puedes cambiar reglas, editar o eliminar registros. Para acceder a la web, abre su enlace de Telegram.',
    requestTimedOut:
      'La solicitud no se completó en 120 segundos. Los cambios realizados se guardaron. Revisa el calendario y los ajustes antes de volver a intentarlo.',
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
    disconnectMessengerFirst:
      'Desconecta primero la cuenta que ya vinculaste a esta aplicación de mensajería.',
    linkAccountChanged: 'La cuenta ha cambiado. Inicia la vinculación de nuevo.',
    requestDifferentTelegramAccount: 'Esta solicitud pertenece a otra cuenta de Telegram.',
    decisionAlreadyFinal: 'La decisión ya es definitiva o esta solicitud no está disponible.',
    authRequestInvalid:
      'Esta solicitud no es válida o no está disponible. Crea una nueva en la web.',
  },
  fr: {
    guideLabel: 'Barème',
    settingsLabel: 'Paramètres',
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
    acceptTermsShort: 'J’accepte',
    acceptTerms: 'J’accepte et j’ai lu la notice',
    activityHelp:
      'Dites-moi ce que vous souhaitez enregistrer. J’utiliserai votre barème pour le sauvegarder. Vous pouvez aussi modifier les règles et les activités, ou supprimer des activités. Pour accéder au site, ouvrez son lien Telegram.',
    requestTimedOut:
      'Votre demande a expiré après 120 secondes. Les modifications déjà effectuées ont été enregistrées. Vérifiez votre calendrier et vos paramètres avant de réessayer.',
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
    disconnectMessengerFirst: 'Déconnectez d’abord le compte déjà associé à cette messagerie.',
    linkAccountChanged: 'Le compte a changé. Recommencez l’association.',
    requestDifferentTelegramAccount: 'Cette demande appartient à un autre compte Telegram.',
    decisionAlreadyFinal: 'Cette décision est déjà définitive ou la demande n’est plus disponible.',
    authRequestInvalid:
      'Cette demande est invalide ou indisponible. Créez une nouvelle demande sur le site.',
  },
  pt: {
    guideLabel: 'Guia de pontos',
    settingsLabel: 'Configurações',
    signInTitle: 'Entrar no Daymerit',
    siteLabel: 'Site',
    requestedAtLabel: 'Solicitado em',
    locationLabel: 'Localização aproximada por IP',
    ipLabel: 'IP',
    networkLabel: 'Rede',
    deviceLabel: 'Dispositivo e navegador',
    platformLabel: 'Plataforma',
    browserTimezoneLabel: 'Fuso horário do navegador',
    networkTimezoneLabel: 'Fuso horário da rede',
    languageLabel: 'Idioma',
    screenLabel: 'Tela',
    unavailable: 'Indisponível',
    signInWarning:
      'O navegador forneceu estes dados. Só autorize o acesso se você fez esta solicitação. O link expira em 10 minutos.',
    approveSignIn: 'Autorizar acesso',
    declineSignIn: 'Recusar',
    signInApproved: 'Acesso autorizado. Volte ao navegador.',
    signInDeclined: 'Acesso recusado.',
    signInAlreadyApproved: 'Este acesso já foi autorizado.',
    signInAlreadyDeclined: 'Este acesso foi recusado.',
    agreement:
      'Para criar sua conta no Daymerit, leia os Termos de uso e o Aviso de privacidade. Toque abaixo para aceitar os termos e confirmar que leu o aviso. Depois, envie a atividade que quer registrar.',
    acceptTermsShort: 'Concordo',
    acceptTerms: 'Aceito os termos e li o aviso',
    activityHelp:
      'Me conte o que você quer registrar. Vou calcular os pontos de acordo com seu guia. Você também pode mudar as regras, editar registros ou excluir atividades. Para entrar no site, abra o link do Telegram que aparece lá.',
    requestTimedOut:
      'Não consegui concluir sua solicitação em 120 segundos. As alterações já feitas foram salvas. Confira o calendário e as configurações antes de tentar de novo.',
    requestFailed:
      'Não consegui terminar. Se concluí alguma alteração, ela ficou salva. Confira o calendário antes de pedir para eu tentar de novo.',
    rateLimited: 'Recebi muitas mensagens de uma vez. Espere um minuto e tente de novo.',
    signInExpired: 'Esta solicitação de acesso expirou. Faça outra pelo site.',
    linkTitle: 'Vincular o Telegram ao Daymerit',
    scopeReply:
      'Posso ajudar com suas atividades, seus pontos, as regras e as configurações da sua conta no Daymerit. O que você quer registrar ou mudar?',
    linkConsent:
      'E-mail que terá acesso: {email}\nSe você autorizar, quem tiver esse e-mail e a senha poderá acessar seu calendário. Só autorize se você solicitou a vinculação.',
    linkWarning: 'Este link expira em 10 minutos.',
    approveLink: 'Autorizar vinculação',
    linkApproved: 'Telegram vinculado. Volte ao navegador.',
    linkDeclined: 'Vinculação recusada.',
    linkAlreadyApproved: 'Esta vinculação já foi autorizada.',
    linkAlreadyDeclined: 'Esta vinculação foi recusada.',
    linkExpired: 'Esta solicitação expirou. Reinicie a vinculação em Conexões.',
    authRequestExpired: 'Esta solicitação expirou. Faça outra pelo site.',
    telegramAlreadyHasCalendar:
      'Esta conta do Telegram já tem um calendário. Entre pelo Telegram e adicione seu e-mail em Configurações. Os calendários existentes não são combinados.',
    disconnectMessengerFirst: 'Primeiro, desconecte a conta já vinculada a este app de mensagens.',
    linkAccountChanged: 'A conta mudou. Reinicie a vinculação.',
    requestDifferentTelegramAccount: 'Esta solicitação é de outra conta do Telegram.',
    decisionAlreadyFinal: 'A solicitação já foi respondida ou não está mais disponível.',
    authRequestInvalid: 'Esta solicitação é inválida ou não está disponível. Faça outra pelo site.',
  },
  ru: {
    guideLabel: 'Правила оценки',
    settingsLabel: 'Настройки',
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
    acceptTermsShort: 'Принимаю',
    acceptTerms: 'Принимаю условия, политика прочитана',
    activityHelp:
      'Пишите, что хотите зафиксировать. Я подберу правило оценки и сохраню запись. Можно менять правила, исправлять и удалять записи. Для входа на сайт откройте ссылку Telegram на сайте.',
    requestTimedOut:
      'Не удалось выполнить запрос за 120 секунд. Уже внесённые изменения сохранены. Перед повторной попыткой проверьте календарь и настройки.',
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
    disconnectMessengerFirst: 'Сначала отключите уже привязанный аккаунт этого мессенджера.',
    linkAccountChanged: 'Аккаунт изменился. Начните привязку заново.',
    requestDifferentTelegramAccount: 'Этот запрос принадлежит другому аккаунту Telegram.',
    decisionAlreadyFinal: 'Решение уже принято окончательно или этот запрос больше недоступен.',
    authRequestInvalid:
      'Этот запрос недействителен или недоступен. Создайте новый запрос на сайте.',
  },
  de: {
    guideLabel: 'Punkteregeln',
    settingsLabel: 'Einstellungen',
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
    acceptTermsShort: 'Ich stimme zu',
    acceptTerms: 'Ich stimme zu und habe die Hinweise gelesen',
    activityHelp:
      'Sag mir, was du erfassen möchtest. Ich verwende deine Punkteregeln zum Speichern. Du kannst auch Regeln ändern und Einträge bearbeiten oder entfernen. Öffne zum Anmelden den Telegram-Link der Website.',
    requestTimedOut:
      'Deine Anfrage konnte in 120 Sekunden nicht abgeschlossen werden. Bereits vorgenommene Änderungen wurden gespeichert. Prüfe deinen Kalender und deine Einstellungen, bevor du es erneut versuchst.',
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
    disconnectMessengerFirst: 'Trenne zuerst das bereits verknüpfte Konto dieses Messengers.',
    linkAccountChanged: 'Das Konto hat sich geändert. Starte die Verknüpfung erneut.',
    requestDifferentTelegramAccount: 'Diese Anfrage gehört zu einem anderen Telegram-Konto.',
    decisionAlreadyFinal:
      'Die Entscheidung ist bereits endgültig oder diese Anfrage ist nicht mehr verfügbar.',
    authRequestInvalid:
      'Diese Anfrage ist ungültig oder nicht verfügbar. Erstelle eine neue Anfrage auf der Website.',
  },
  ja: {
    guideLabel: 'スコアガイド',
    settingsLabel: '設定',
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
    acceptTermsShort: '同意する',
    acceptTerms: '規約に同意し、通知を読みました',
    activityHelp:
      '記録したいことを教えてください。スコアガイドを使って保存します。ルールの変更や記録の編集・削除もできます。サイトへのログインには、サイトのTelegramリンクを開いてください。',
    requestTimedOut:
      '120秒以内に処理が完了しませんでした。完了した変更は保存されています。再試行する前にカレンダーと設定を確認してください。',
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
    disconnectMessengerFirst:
      'まず、このメッセージアプリで連携済みのアカウントの連携を解除してください。',
    linkAccountChanged: 'アカウントが変更されました。連携をやり直してください。',
    requestDifferentTelegramAccount: 'このリクエストは別のTelegramアカウントのものです。',
    decisionAlreadyFinal: 'すでに確定済みか、このリクエストは利用できません。',
    authRequestInvalid:
      'このリクエストは無効か利用できません。サイトで新しいリクエストを作成してください。',
  },
  it: {
    guideLabel: 'Guida ai punti',
    settingsLabel: 'Impostazioni',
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
    acceptTermsShort: 'Accetto',
    acceptTerms: 'Accetto e ho letto l’informativa',
    activityHelp:
      'Dimmi cosa vuoi registrare. Userò la tua guida ai punti per salvarlo. Puoi anche cambiare le regole, modificare o rimuovere attività. Per accedere al sito, apri il suo link Telegram.',
    requestTimedOut:
      'Non è stato possibile completare la richiesta in 120 secondi. Le modifiche già effettuate sono state salvate. Controlla il calendario e le impostazioni prima di riprovare.',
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
    disconnectMessengerFirst:
      'Scollega prima l’account già collegato per questa app di messaggistica.',
    linkAccountChanged: 'L’account è cambiato. Riavvia il collegamento.',
    requestDifferentTelegramAccount: 'Questa richiesta appartiene a un altro account Telegram.',
    decisionAlreadyFinal: 'La decisione è già definitiva o questa richiesta non è più disponibile.',
    authRequestInvalid:
      'Questa richiesta non è valida o non è disponibile. Creane una nuova sul sito.',
  },
  uk: {
    guideLabel: 'Довідник балів',
    settingsLabel: 'Налаштування',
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
    acceptTermsShort: 'Погоджуюся',
    acceptTerms: 'Приймаю умови, політику прочитано',
    activityHelp:
      'Пишіть, що хочете зафіксувати. Я застосую ваш довідник балів і збережу запис. Також можна змінювати правила, редагувати й видаляти записи. Для входу на сайт відкрийте його посилання для Telegram.',
    requestTimedOut:
      'Не вдалося виконати запит за 120 секунд. Уже внесені зміни збережено. Перед повторною спробою перевірте календар і налаштування.',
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
    disconnectMessengerFirst:
      'Спочатку від’єднайте вже прив’язаний обліковий запис цього месенджера.',
    linkAccountChanged: 'Акаунт змінився. Почніть прив’язування знову.',
    requestDifferentTelegramAccount: 'Цей запит належить іншому акаунту Telegram.',
    decisionAlreadyFinal: 'Рішення вже остаточне або цей запит більше недоступний.',
    authRequestInvalid: 'Цей запит недійсний або недоступний. Створіть новий запит на сайті.',
  },
};

const KNOWN_AUTH_ERROR_KEYS: Readonly<Record<string, BotAuthErrorKey | 'authRequestExpired'>> = {
  'Disconnect the account already linked for this messenger first.': 'disconnectMessengerFirst',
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

export const botText = (code: unknown, key: BotMessageKey | BotAuthErrorKey): string =>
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
    if (error.applicationCode === 'MESSENGER_CALENDAR_CONFLICT') {
      return translate(code, 'telegramAlreadyHasCalendar');
    }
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

const recapUnits = {
  en: [
    ['point', 'points'],
    ['entry', 'entries'],
  ],
  zh: [
    ['分', '分'],
    ['条记录', '条记录'],
  ],
  es: [
    ['punto', 'puntos'],
    ['registro', 'registros'],
  ],
  fr: [
    ['point', 'points'],
    ['entrée', 'entrées'],
  ],
  pt: [
    ['ponto', 'pontos'],
    ['registro', 'registros'],
  ],
  ru: [
    ['балл', 'баллов', 'балла'],
    ['запись', 'записей', 'записи'],
  ],
  de: [
    ['Punkt', 'Punkte'],
    ['Eintrag', 'Einträge'],
  ],
  ja: [
    ['ポイント', 'ポイント'],
    ['件', '件'],
  ],
  it: [
    ['punto', 'punti'],
    ['voce', 'voci'],
  ],
  uk: [
    ['бал', 'балів', 'бали'],
    ['запис', 'записів', 'записи'],
  ],
} as const;

export function recapCount(language: string, value: number, unit: 'points' | 'entries') {
  const code = normalizeLanguageOrName(language);
  const forms = recapUnits[code][unit === 'points' ? 0 : 1];
  // Keep the plural for zero points in Portuguese. pt-BR would select the singular.
  const plural = new Intl.PluralRules(localeForLanguage(code)).select(value);
  const word = plural === 'one' ? forms[0] : plural === 'few' ? forms[2] : forms[1];
  const gap = code === 'zh' || code === 'ja' ? '' : ' ';
  const count = code === 'pt' || code === 'en' ? value.toLocaleString(displayLocale(code)) : value;
  return `${count}${gap}${word ?? forms[1]}`;
}

const audioUnavailable = {
  en: 'Voice transcription is unavailable right now. Please type your message or try again later.',
  ru: 'Распознавание речи сейчас недоступно. Напиши текстом или попробуй позже.',
  es: 'La transcripción de voz no está disponible ahora. Escribe tu mensaje o inténtalo más tarde.',
  pt: 'A transcrição de voz está indisponível no momento. Digite sua mensagem ou tente de novo mais tarde.',
  fr: 'La transcription vocale est indisponible pour le moment. Écrivez votre message ou réessayez plus tard.',
  de: 'Die Spracherkennung ist gerade nicht verfügbar. Schreib deine Nachricht oder versuch es später noch einmal.',
  ja: '現在、音声を文字に変換できません。メッセージを入力するか、しばらくしてからもう一度お試しください。',
  it: 'La trascrizione vocale non è disponibile al momento. Scrivi il messaggio o riprova più tardi.',
  uk: 'Розпізнавання мовлення зараз недоступне. Напиши повідомлення текстом або спробуй пізніше.',
  zh: '语音转文字暂时不可用。请打字发送消息，或稍后再试。',
};

const introductions = {
  ru: [
    'Привет! Я **Daymerit** 👋 Пиши мне или присылай **голосовые**. Я буду записывать события твоего дня в календарь и считать баллы по твоим правилам.\n\nПо умолчанию цель — **20 баллов в день**. Привычнее считать до **100**? Тогда настроим цель и баллы за каждое занятие под тебя.',
    '**Ты задаёшь правила**\nДопустим, ты хочешь бегать по вторникам. Попроси меня засчитывать только такие пробежки и добавлять 2 балла, если в тот же день была ещё и силовая тренировка. Потом достаточно сказать «Пробежка, 5 км».',
    '**Я помогу вспомнить детали**\nЧерез месяц спроси, сколько было пробежек по вторникам и сколько из них совпало с силовой. А ещё могу найти дни, когда было время на чтение, перечислить досмотренные сериалы или напомнить, что уже записано за сегодня.',
    '**Вместе подведём итоги**\nМожем разобрать день, последние 10 дней или целый месяц. Я покажу на графике, как менялись баллы, и расскажу, что повлияло на результат. Потом можешь уточнить, за что списывались баллы и какая цель тебе по силам в таком темпе.',
    'Расскажешь, как проходит твой день?',
    'Начнём с этого? Если что-то не так, поправь меня.',
    'Хорошо, ничего не делаю.',
    'Пришли, пожалуйста, просьбу ещё раз.',
    'Не удалось разобрать аудио. Пришли короткое голосовое или напиши текстом.',
    'Уточни, пожалуйста, выполнить твою первую просьбу или отменить?',
  ],
  en: [
    'Hi, I’m **Daymerit** 👋 You can type or send me **voice messages**. Tell me about your day and I’ll add the activities to your calendar and tally the points.\n\nThe default goal is **20 points a day**. If you prefer a scale of **100**, we can adjust the goal and scoring rules together.',
    '**You set the rules**\nSay you want to run on Tuesdays. Just tell me “Only count my Tuesday runs. If I do strength training that day too, give me 2 extra points.”',
    '**I’ll help you remember**\nA month later, ask how many Tuesdays you went running. I can also tell you how often you read, which shows you finished, or what you’ve already logged today.',
    '**Let’s look back together**\nAsk how the last 10 days went. I’ll show you a chart and what earned you the most points. Then we can look at what cost you points and whether your goal fits your pace. We can do the same for a single day or a whole month.',
    'How’s your day going? Tell me about one thing you’ve done so far.',
    'Want me to start with this? Let me know if I got anything wrong.',
    'Okay, I won’t do anything with that.',
    'Please send that request again.',
    'I couldn’t transcribe that audio. Try a short voice note or type your message.',
    'Just to check, should I go ahead with your first request or cancel it?',
  ],
  es: [
    '¡Hola! Soy **Daymerit** 👋 Puedes escribirme o enviarme **notas de voz**. Cuéntame cómo te fue el día y anotaré las actividades en tu calendario y sumaré los puntos.\n\nLa meta inicial es de **20 puntos al día**. Si prefieres una escala de **100**, podemos ajustar la meta y las reglas.',
    '**Tú pones las reglas**\nImagina que quieres salir a correr los martes. Basta con decirme «Cuenta solo las carreras de los martes. Si ese día también hago ejercicios de fuerza, suma 2 puntos extra».',
    '**Te ayudo a recordar los detalles**\nAl cabo de un mes puedes preguntarme cuántos martes saliste a correr. También te diré con qué frecuencia leíste, qué series terminaste o qué llevas anotado hoy.',
    '**Repasemos cómo te ha ido**\nPregúntame por los últimos 10 días. Te enseñaré un gráfico y te contaré qué te dio más puntos. Luego podemos ver dónde perdiste puntos y si la meta encaja con tu ritmo. También podemos repasar un día o un mes entero.',
    '¿Cómo va tu día? Cuéntame algo que hayas hecho hoy.',
    '¿Empezamos por aquí? Si entendí algo mal, corrígeme.',
    'De acuerdo, no haré nada.',
    'Vuelve a enviarme tu petición, por favor.',
    'No pude transcribir el audio. Prueba con un mensaje de voz corto o escríbeme.',
    '¿Quieres que haga lo que pediste al principio o que lo cancele?',
  ],
  pt: [
    'Oi, eu sou o **Daymerit** 👋 Pode me escrever ou mandar **mensagens de voz**. Me conte como foi seu dia e eu registro as atividades no calendário e somo os pontos.\n\nA meta inicial é de **20 pontos por dia**. Prefere uma escala de **100**? A gente pode ajustar a meta e as regras.',
    '**Você define as regras**\nVocê pode me pedir algo como “Conte só as corridas de terça-feira. Se eu também fizer musculação no mesmo dia, some mais 2 pontos.”',
    '**Eu ajudo você a lembrar**\nDaqui a um mês, pergunte em quantas terças você correu. Também posso dizer quantas vezes você leu, quais séries terminou de assistir ou o que já registrou hoje.',
    '**Vamos fazer um balanço juntos?**\nPergunte como foram os últimos 10 dias. Vou mostrar um gráfico e contar o que mais rendeu pontos. Aí podemos ver onde você perdeu pontos e se a meta combina com seu ritmo. Também dá para fazer isso com um dia ou um mês inteiro.',
    'Como está seu dia? Me conte uma coisa que você já fez hoje.',
    'Quer que eu comece por aqui? Se entendi algo errado, pode me corrigir.',
    'Tudo bem, vou deixar como está.',
    'Pode mandar seu pedido de novo?',
    'Não consegui transcrever o áudio. Tente mandar uma mensagem de voz curta ou escreva aqui.',
    'Só para confirmar, você quer que eu siga com o pedido inicial ou cancele?',
  ],
  fr: [
    'Bonjour, je suis **Daymerit** 👋 Vous pouvez m’écrire ou m’envoyer des **messages vocaux**. Racontez-moi votre journée et je noterai vos activités dans le calendrier en comptant les points.\n\nL’objectif par défaut est de **20 points par jour**. Si vous préférez une échelle de **100**, on peut adapter l’objectif et le barème.',
    '**Vous fixez les règles**\nImaginons que vous souhaitiez courir le mardi. Il suffit de me dire «\u00a0Compte seulement les courses du mardi. Si je fais aussi de la musculation ce jour-là, ajoute 2 points.\u00a0»',
    '**Je vous aide à retrouver les détails**\nUn mois plus tard, demandez-moi combien de mardis vous avez couru. Je peux aussi vous dire à quelle fréquence vous avez lu, quelles séries vous avez terminées ou ce qui est déjà noté pour aujourd’hui.',
    '**Faisons le point ensemble**\nDemandez-moi le bilan des 10 derniers jours. Je vous montrerai un graphique et ce qui vous a rapporté le plus de points. Ensuite, on pourra voir où vous avez perdu des points et si l’objectif convient à votre rythme. On peut aussi faire le bilan d’un jour ou d’un mois entier.',
    'Comment se passe votre journée\u202f? Racontez-moi une chose que vous avez faite aujourd’hui.',
    'On commence par là\u202f? Si j’ai mal compris, dites-le-moi.',
    'D’accord, je ne fais rien.',
    'Renvoyez votre demande, s’il vous plaît.',
    'Je n’ai pas pu transcrire cet audio. Essayez un message vocal court ou écrivez-moi.',
    'Voulez-vous que je donne suite à votre première demande ou que je l’annule\u202f?',
  ],
  de: [
    'Hallo, ich bin **Daymerit** 👋 Du kannst mir schreiben oder **Sprachnachrichten** schicken. Erzähl mir von deinem Tag. Ich trage deine Aktivitäten in den Kalender ein und zähle die Punkte zusammen.\n\nDas Tagesziel liegt anfangs bei **20 Punkten**. Wenn du lieber mit **100** rechnest, passen wir Ziel und Regeln an.',
    '**Du legst die Regeln fest**\nAngenommen, du möchtest dienstags laufen gehen. Sag mir einfach „Zähle nur meine Läufe am Dienstag. Wenn ich am selben Tag auch Krafttraining mache, gib mir 2 Extrapunkte.“',
    '**Ich helfe dir, dich zu erinnern**\nEinen Monat später kannst du mich fragen, an wie vielen Dienstagen du laufen warst. Ich kann dir auch sagen, wie oft du gelesen hast, welche Serien du zu Ende geschaut hast oder was für heute schon eingetragen ist.',
    '**Wir schauen gemeinsam zurück**\nFrag mich, wie die letzten 10 Tage liefen. Ich zeige dir ein Diagramm und erzähle dir, was dir die meisten Punkte gebracht hat. Dann können wir schauen, wo du Punkte verloren hast und ob dein Ziel zu deinem Tempo passt. Das geht auch für einen Tag oder einen ganzen Monat.',
    'Wie läuft dein Tag? Erzähl mir von einer Sache, die du heute schon gemacht hast.',
    'Fangen wir damit an? Sag Bescheid, falls ich etwas falsch verstanden habe.',
    'Okay, ich lasse es dabei.',
    'Schick die Anfrage bitte noch einmal.',
    'Ich konnte die Aufnahme nicht verstehen. Versuch es mit einer kurzen Sprachnachricht oder schreib mir.',
    'Soll ich deine erste Anfrage ausführen oder verwerfen?',
  ],
  it: [
    'Ciao, sono **Daymerit** 👋 Puoi scrivermi o mandarmi **messaggi vocali**. Raccontami la tua giornata e io annoterò le attività sul calendario e sommerò i punti.\n\nL’obiettivo iniziale è di **20 punti al giorno**. Se preferisci una scala da **100**, possiamo adattare l’obiettivo e le regole.',
    '**Le regole le decidi tu**\nMettiamo che tu voglia correre il martedì. Basta dirmi «Conta solo le corse del martedì. Se quel giorno faccio anche allenamento di forza, aggiungi 2 punti».',
    '**Ti aiuto a ricordare i dettagli**\nDopo un mese puoi chiedermi quanti martedì hai corso. Posso anche dirti quanto spesso hai letto, quali serie hai finito di vedere o cosa hai già registrato oggi.',
    '**Facciamo il punto insieme**\nChiedimi come sono andati gli ultimi 10 giorni. Ti mostrerò un grafico e ti dirò cosa ti ha fatto guadagnare più punti. Poi possiamo vedere dove hai perso punti e se l’obiettivo è adatto al tuo ritmo. Possiamo anche rivedere una giornata o un mese intero.',
    'Come sta andando la giornata? Raccontami una cosa che hai fatto oggi.',
    'Cominciamo da qui? Se ho capito male, correggimi.',
    'Va bene, non faccio nulla.',
    'Rimandami la richiesta, per favore.',
    'Non sono riuscito a trascrivere l’audio. Prova con un vocale breve o scrivimi.',
    'Vuoi che proceda con la prima richiesta o che la annulli?',
  ],
  uk: [
    'Привіт! Я **Daymerit** 👋 Можеш писати мені або надсилати **голосові повідомлення**. Розкажи, як минув день, а я запишу події в календар і порахую бали.\n\nПочаткова ціль — **20 балів на день**. Якщо зручніше рахувати до **100**, можемо змінити ціль і правила.',
    '**Ти задаєш правила**\nСкажімо, ти хочеш бігати щовівторка. Просто скажи мені «Зараховуй пробіжки лише у вівторок. Якщо того ж дня було ще й силове тренування, додай 2 бали».',
    '**Я допоможу згадати деталі**\nЗа місяць можеш запитати, скільки вівторків вдалося не пропустити. Ще я можу нагадати, у які дні був час на читання, які серіали вдалося додивитися або що вже записано за сьогодні.',
    '**Разом підіб’ємо підсумки**\nЗапитай, як минули останні 10 днів. Покажу графік і розповім, що принесло найбільше балів. Потім обговоримо, за що знімалися бали й чи підходить тобі ціль. Так само можна розібрати один день або цілий місяць.',
    'Як минає твій день? Розкажи, що вже вдалося зробити.',
    'Почнемо з цього? Якщо щось не так, виправ мене.',
    'Добре, нічого не роблю.',
    'Надішли, будь ласка, прохання ще раз.',
    'Не вдалося розібрати аудіо. Надішли коротке голосове повідомлення або напиши текстом.',
    'Уточни, будь ласка, виконати перше прохання чи скасувати його?',
  ],
  ja: [
    'こんにちは、**Daymerit**です 👋 テキストでも**音声メッセージ**でも、今日の出来事を聞かせてください。カレンダーに記録して、ポイントを計算します。\n\n最初の目標は**1日20ポイント**です。**100ポイント**のほうが分かりやすければ、目標も配点も調整できます。',
    '**ルールは自分で決められます**\n例えば毎週火曜日に走りたいなら、「火曜日のランニングだけ数えて。同じ日に筋トレもしたら2ポイント追加して」と伝えてください。',
    '**過去の記録もすぐ調べられます**\n1か月後には、火曜日に何回走れたかを聞けます。読書の頻度や見終えたドラマ、今日すでに記録したことも調べられます。',
    '**一緒に振り返りましょう**\n「最近の10日間はどうだった？」と聞くと、グラフを示し、何で一番ポイントを獲得したかをお伝えします。続けて、何で減点されたか、今のペースに目標が合っているかも話し合えます。1日でも1か月でも振り返れます。',
    '今日はどんな一日ですか？ これまでにしたことを一つ教えてください。',
    'ここから始めましょうか？ 間違っていたら教えてください。',
    'わかりました。今回は何もしません。',
    'もう一度依頼を送ってください。',
    '音声を聞き取れませんでした。短い音声かテキストで送ってください。',
    '最初の依頼を進めますか？ それとも取り消しますか？',
  ],
  zh: [
    '你好，我是**Daymerit** 👋 你可以打字，也可以发**语音消息**。告诉我今天做了什么，我会把这些事记在日历里，帮你算好分数。\n\n默认目标是**每天20分**。如果你更习惯用**100分**，我们可以一起调整目标和计分规则。',
    '**规则由你来定**\n比如你想每周二跑步，就可以告诉我“只算周二的跑步。如果当天还做了力量训练，就再加2分。”',
    '**我帮你回忆细节**\n一个月后，你可以问我有几个周二去跑了步。你也可以问我多久读一次书、看完了哪些剧，或者今天已经记了什么。',
    '**一起看看进展**\n问问我最近10天过得怎么样。我会画出图表，告诉你哪些活动得分最多。接下来，我们可以聊聊哪些事扣了分，现在的目标是否适合你的节奏。也可以回顾一天或整个月。',
    '今天过得怎么样？说说你今天做过的一件事吧。',
    '我们从这件事开始好吗？要是我理解错了，请告诉我。',
    '好的，不执行这条请求。',
    '请重新发送这条请求。',
    '没听清这段音频。请发一条短语音或打字告诉我。',
    '你想让我继续处理最初的请求，还是取消它？',
  ],
} as const;

export function telegramIntroductionCopy(language: string) {
  const code = normalizeLanguageOrName(language);
  const [hello, entry, history, recap, invite, confirm, cancelled, expired, audioFailed, clarify] =
    introductions[code];
  return {
    hello,
    entry,
    history,
    recap,
    invite,
    confirm,
    cancelled,
    expired,
    audioFailed,
    audioUnavailable: audioUnavailable[code],
    clarify,
  };
}
