import { languageCode } from './auth/users.js';
const rows: Record<string, readonly [string, string, string, string, string]> = {
  en: [
    'Verify your email',
    'Verify your email to continue with Daymerit.',
    'Reset your password',
    'Choose a new password for Daymerit.',
    'If you did not request this, ignore this email.',
  ],
  ru: [
    'Подтвердите почту',
    'Подтвердите почту, чтобы продолжить в Daymerit.',
    'Сброс пароля',
    'Придумайте новый пароль для Daymerit.',
    'Если вы не отправляли запрос, проигнорируйте письмо.',
  ],
  es: [
    'Verifica tu correo',
    'Verifica tu correo para continuar en Daymerit.',
    'Restablece tu contraseña',
    'Elige una nueva contraseña para Daymerit.',
    'Si no lo solicitaste, ignora este correo.',
  ],
  pt: [
    'Confirma o teu email',
    'Confirma o teu email para continuar no Daymerit.',
    'Repor palavra-passe',
    'Escolhe uma nova palavra-passe para o Daymerit.',
    'Se não fizeste este pedido, ignora este email.',
  ],
  fr: [
    'Vérifiez votre adresse e-mail',
    'Vérifiez votre adresse e-mail pour continuer sur Daymerit.',
    'Réinitialisez votre mot de passe',
    'Choisissez un nouveau mot de passe pour Daymerit.',
    'Si vous n’avez pas fait cette demande, ignorez cet e-mail.',
  ],
  de: [
    'E-Mail bestätigen',
    'Bestätige deine E-Mail-Adresse, um Daymerit zu nutzen.',
    'Passwort zurücksetzen',
    'Wähle ein neues Passwort für Daymerit.',
    'Falls du dies nicht angefordert hast, ignoriere diese E-Mail.',
  ],
  it: [
    'Verifica la tua email',
    'Verifica la tua email per continuare su Daymerit.',
    'Reimposta la password',
    'Scegli una nuova password per Daymerit.',
    'Se non hai richiesto questa operazione, ignora questa email.',
  ],
  uk: [
    'Підтвердьте пошту',
    'Підтвердьте пошту, щоб продовжити в Daymerit.',
    'Скидання пароля',
    'Придумайте новий пароль для Daymerit.',
    'Якщо ви не надсилали запит, проігноруйте лист.',
  ],
  ja: [
    'メールアドレスの認証',
    'メールアドレスを認証してDaymeritを利用してください。',
    'パスワードの再設定',
    'Daymeritの新しいパスワードを設定してください。',
    '心当たりがない場合は、このメールを無視してください。',
  ],
  zh: [
    '验证邮箱',
    '验证邮箱后继续使用Daymerit。',
    '重置密码',
    '请设置新的Daymerit密码。',
    '如果您没有提出此请求，请忽略此邮件。',
  ],
};
export function emailCopy(language: string, reset: boolean) {
  const row = rows[languageCode(language)] || rows.en;
  if (!row) throw Error('Missing email copy');
  return { subject: reset ? row[2] : row[0], intro: reset ? row[3] : row[1], footer: row[4] };
}
