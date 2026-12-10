import {
  createFixedCatalogTranslator,
  type TranslationResources,
} from '../../../shared/i18n/engine.js';
import { languageCode } from '../../models/users.js';

export type EmailCopyKey =
  | 'verifySubject'
  | 'verifyIntro'
  | 'resetSubject'
  | 'resetIntro'
  | 'changeEmailSubject'
  | 'changeEmailIntro'
  | 'footer';

export type EmailCopyKind = 'verify' | 'reset' | 'change_email';

const catalogs: TranslationResources<EmailCopyKey> = {
  en: {
    verifySubject: 'Verify your email',
    verifyIntro: 'Verify your email to continue with Daymerit.',
    resetSubject: 'Reset your password',
    resetIntro: 'Choose a new password for Daymerit.',
    changeEmailSubject: 'Confirm your new email',
    changeEmailIntro: 'Confirm your new email address for Daymerit.',
    footer: 'If you did not request this, ignore this email.',
  },
  zh: {
    verifySubject: '验证邮箱',
    verifyIntro: '验证邮箱后继续使用Daymerit。',
    resetSubject: '重置密码',
    resetIntro: '请设置新的Daymerit密码。',
    changeEmailSubject: '确认新邮箱',
    changeEmailIntro: '请确认您在Daymerit的新邮箱地址。',
    footer: '如果您没有提出此请求，请忽略此邮件。',
  },
  es: {
    verifySubject: 'Verifica tu correo',
    verifyIntro: 'Verifica tu correo para continuar en Daymerit.',
    resetSubject: 'Restablece tu contraseña',
    resetIntro: 'Elige una nueva contraseña para Daymerit.',
    changeEmailSubject: 'Confirma tu nuevo correo',
    changeEmailIntro: 'Confirma tu nueva dirección de correo para Daymerit.',
    footer: 'Si no lo solicitaste, ignora este correo.',
  },
  fr: {
    verifySubject: 'Vérifiez votre adresse e-mail',
    verifyIntro: 'Vérifiez votre adresse e-mail pour continuer sur Daymerit.',
    resetSubject: 'Réinitialisez votre mot de passe',
    resetIntro: 'Choisissez un nouveau mot de passe pour Daymerit.',
    changeEmailSubject: 'Confirmez votre nouvelle adresse e-mail',
    changeEmailIntro: 'Confirmez votre nouvelle adresse e-mail pour Daymerit.',
    footer: 'Si vous n’avez pas fait cette demande, ignorez cet e-mail.',
  },
  pt: {
    verifySubject: 'Confirma o teu email',
    verifyIntro: 'Confirma o teu email para continuar no Daymerit.',
    resetSubject: 'Repõe a tua palavra-passe',
    resetIntro: 'Escolhe uma nova palavra-passe para o Daymerit.',
    changeEmailSubject: 'Confirma o teu novo email',
    changeEmailIntro: 'Confirma o teu novo endereço de email para o Daymerit.',
    footer: 'Se não fizeste este pedido, ignora este email.',
  },
  ru: {
    verifySubject: 'Подтвердите почту',
    verifyIntro: 'Подтвердите почту, чтобы продолжить в Daymerit.',
    resetSubject: 'Сброс пароля',
    resetIntro: 'Придумайте новый пароль для Daymerit.',
    changeEmailSubject: 'Подтвердите новую почту',
    changeEmailIntro: 'Подтвердите новый адрес электронной почты для Daymerit.',
    footer: 'Если вы не отправляли запрос, проигнорируйте письмо.',
  },
  de: {
    verifySubject: 'E-Mail bestätigen',
    verifyIntro: 'Bestätige deine E-Mail-Adresse, um Daymerit zu nutzen.',
    resetSubject: 'Passwort zurücksetzen',
    resetIntro: 'Wähle ein neues Passwort für Daymerit.',
    changeEmailSubject: 'Neue E-Mail bestätigen',
    changeEmailIntro: 'Bestätige deine neue E-Mail-Adresse für Daymerit.',
    footer: 'Falls du dies nicht angefordert hast, ignoriere diese E-Mail.',
  },
  ja: {
    verifySubject: 'メールアドレスの認証',
    verifyIntro: 'メールアドレスを認証してDaymeritを利用してください。',
    resetSubject: 'パスワードの再設定',
    resetIntro: 'Daymeritの新しいパスワードを設定してください。',
    changeEmailSubject: '新しいメールアドレスの確認',
    changeEmailIntro: 'Daymeritの新しいメールアドレスを確認してください。',
    footer: '心当たりがない場合は、このメールを無視してください。',
  },
  it: {
    verifySubject: 'Verifica la tua email',
    verifyIntro: 'Verifica la tua email per continuare su Daymerit.',
    resetSubject: 'Reimposta la password',
    resetIntro: 'Scegli una nuova password per Daymerit.',
    changeEmailSubject: 'Conferma la tua nuova email',
    changeEmailIntro: 'Conferma il tuo nuovo indirizzo email per Daymerit.',
    footer: 'Se non hai richiesto questa operazione, ignora questa email.',
  },
  uk: {
    verifySubject: 'Підтвердьте пошту',
    verifyIntro: 'Підтвердьте пошту, щоб продовжити в Daymerit.',
    resetSubject: 'Скидання пароля',
    resetIntro: 'Придумайте новий пароль для Daymerit.',
    changeEmailSubject: 'Підтвердьте нову пошту',
    changeEmailIntro: 'Підтвердьте нову електронну пошту для Daymerit.',
    footer: 'Якщо ви не надсилали запит, проігноруйте лист.',
  },
};

const translate = await createFixedCatalogTranslator(catalogs);

export function emailCopy(language: string, kind: boolean | EmailCopyKind) {
  const code = languageCode(language);
  const resolved: EmailCopyKind = typeof kind === 'boolean' ? (kind ? 'reset' : 'verify') : kind;
  if (resolved === 'change_email') {
    return {
      subject: translate(code, 'changeEmailSubject'),
      intro: translate(code, 'changeEmailIntro'),
      footer: translate(code, 'footer'),
    };
  }
  return {
    subject: translate(code, resolved === 'reset' ? 'resetSubject' : 'verifySubject'),
    intro: translate(code, resolved === 'reset' ? 'resetIntro' : 'verifyIntro'),
    footer: translate(code, 'footer'),
  };
}
