import { catalogs } from './index.js';
const keys =
  'Connect your assistant|Choose an assistant. We’ll take it from here.|Choose your assistant|Back to Settings|Add Daymerit|Paste the connection URL|Name it Daymerit. Choose OAuth.|Sign in and approve|Then select @Daymerit in your chat.|Then enable Daymerit in your conversation.|Open {assistant}|More help|Official instructions|Cloud assistants need the deployed HTTPS address. This is a local preview.|Your calendar stays yours. Disconnect any time in Settings.'.split(
    '|',
  );
const rows: Record<string, string> = {
  ru: 'Подключите помощника|Выберите помощника. Мы подскажем, что дальше.|Выберите помощника|Назад к настройкам|Добавьте Daymerit|Вставьте адрес подключения|Назовите Daymerit. Выберите OAuth.|Войдите и подтвердите|Затем выберите @Daymerit в чате.|Затем включите Daymerit в разговоре.|Открыть {assistant}|Подробнее|Официальная инструкция|Облачным помощникам нужен опубликованный HTTPS-адрес. Сейчас это локальный просмотр.|Ваш календарь остаётся вашим. Отключить можно в настройках.',
  es: 'Conecta tu asistente|Elige un asistente. Te guiaremos paso a paso.|Elige tu asistente|Volver a Ajustes|Añade Daymerit|Pega la URL de conexión|Ponle Daymerit. Elige OAuth.|Inicia sesión y autoriza|Después selecciona @Daymerit en el chat.|Después activa Daymerit en la conversación.|Abrir {assistant}|Más ayuda|Instrucciones oficiales|Los asistentes en la nube necesitan la dirección HTTPS publicada. Esta es una vista local.|Tu calendario sigue siendo tuyo. Desconecta cuando quieras en Ajustes.',
  pt: 'Liga o teu assistente|Escolhe um assistente. Guiamos-te nos próximos passos.|Escolhe o teu assistente|Voltar às Definições|Adiciona o Daymerit|Cola a URL de ligação|Dá-lhe o nome Daymerit. Escolhe OAuth.|Inicia sessão e autoriza|Depois seleciona @Daymerit na conversa.|Depois ativa o Daymerit na conversa.|Abrir {assistant}|Mais ajuda|Instruções oficiais|Os assistentes na nuvem precisam da ligação HTTPS publicada. Esta é uma pré-visualização local.|O calendário continua a ser teu. Podes desligar nas Definições.',
  fr: 'Connectez votre assistant|Choisissez un assistant. Nous vous guidons pour la suite.|Choisissez votre assistant|Retour aux paramètres|Ajoutez Daymerit|Collez l’URL de connexion|Nommez-le Daymerit. Choisissez OAuth.|Connectez-vous et autorisez|Puis sélectionnez @Daymerit dans le chat.|Puis activez Daymerit dans la conversation.|Ouvrir {assistant}|Plus d’aide|Instructions officielles|Les assistants cloud ont besoin de l’adresse HTTPS publiée. Ceci est un aperçu local.|Votre calendrier reste le vôtre. Déconnectez l’app dans les paramètres.',
  de: 'Verbinde deinen Assistenten|Wähle einen Assistenten. Wir zeigen dir die nächsten Schritte.|Wähle deinen Assistenten|Zurück zu Einstellungen|Daymerit hinzufügen|Verbindungs-URL einfügen|Nenne ihn Daymerit. Wähle OAuth.|Anmelden und bestätigen|Wähle dann @Daymerit im Chat.|Aktiviere dann Daymerit im Gespräch.|{assistant} öffnen|Weitere Hilfe|Offizielle Anleitung|Cloud-Assistenten benötigen die veröffentlichte HTTPS-Adresse. Dies ist eine lokale Vorschau.|Dein Kalender bleibt deiner. Jederzeit in den Einstellungen trennen.',
  it: 'Collega il tuo assistente|Scegli un assistente. Ti guidiamo nei prossimi passi.|Scegli il tuo assistente|Torna alle Impostazioni|Aggiungi Daymerit|Incolla l’URL di connessione|Chiamalo Daymerit. Scegli OAuth.|Accedi e autorizza|Poi seleziona @Daymerit nella chat.|Poi attiva Daymerit nella conversazione.|Apri {assistant}|Altre informazioni|Istruzioni ufficiali|Gli assistenti cloud richiedono l’indirizzo HTTPS pubblicato. Questa è un’anteprima locale.|Il calendario resta tuo. Puoi scollegare l’app nelle Impostazioni.',
  uk: 'Підключіть помічника|Виберіть помічника. Ми підкажемо наступні кроки.|Виберіть помічника|Назад до налаштувань|Додайте Daymerit|Вставте адресу підключення|Назвіть Daymerit. Виберіть OAuth.|Увійдіть і підтвердьте|Потім виберіть @Daymerit у чаті.|Потім увімкніть Daymerit у розмові.|Відкрити {assistant}|Докладніше|Офіційна інструкція|Хмарним помічникам потрібна опублікована HTTPS-адреса. Це локальний перегляд.|Календар залишається вашим. Відключити можна в налаштуваннях.',
  ja: 'アシスタントを接続|アシスタントを選んでください。手順をご案内します。|アシスタントを選択|設定に戻る|Daymeritを追加|接続URLを貼り付け|名前をDaymeritにしてOAuthを選択。|ログインして承認|チャットで@Daymeritを選択します。|会話でDaymeritを有効にします。|{assistant}を開く|詳しいヘルプ|公式の手順|クラウドのアシスタントには公開HTTPSアドレスが必要です。これはローカルプレビューです。|カレンダーはあなただけのものです。設定でいつでも接続解除できます。',
  zh: '连接您的助手|选择助手，我们将引导您完成接下来的步骤。|选择您的助手|返回设置|添加Daymerit|粘贴连接地址|名称填Daymerit，选择OAuth。|登录并批准|然后在聊天中选择@Daymerit。|然后在对话中启用Daymerit。|打开{assistant}|更多帮助|官方说明|云端助手需要已发布的HTTPS地址。这是本地预览。|您的日历始终属于您，可随时在设置中断开连接。',
};
keys.forEach((key) => (catalogs.en![key] = key));
for (const [code, row] of Object.entries(rows)) {
  const values = row.split('|');
  if (values.length !== keys.length) throw Error('Incomplete guide translation ' + code);
  keys.forEach((key, i) => (catalogs[code]![key] = values[i] || key));
}

const extras = {
  'Local preview · deploy to connect': [
    'Локальный просмотр · для подключения нужен деплой',
    'Vista local · publica para conectar',
    'Pré-visualização local · publica para ligar',
    'Aperçu local · publier pour connecter',
    'Lokale Vorschau · zum Verbinden veröffentlichen',
    'Anteprima locale · pubblica per collegare',
    'Локальний перегляд · для підключення потрібна публікація',
    'ローカルプレビュー・接続には公開が必要です',
    '本地预览 · 发布后可连接',
  ],
  'If asked, choose Automatic registration (DCR).': [
    'Если спросят, выберите автоматическую регистрацию (DCR).',
    'Si te lo pide, elige registro automático (DCR).',
    'Se for pedido, escolhe registo automático (DCR).',
    'Si demandé, choisissez l’enregistrement automatique (DCR).',
    'Wenn gefragt, wähle automatische Registrierung (DCR).',
    'Se richiesto, scegli la registrazione automatica (DCR).',
    'Якщо запитають, виберіть автоматичну реєстрацію (DCR).',
    '選択を求められたら、自動登録（DCR）を選んでください。',
    '如有提示，请选择自动注册（DCR）。',
  ],
  'Your workspace may need an administrator to add this connection.': [
    'В вашем пространстве может потребоваться помощь администратора.',
    'Puede que tu espacio necesite que un administrador añada la conexión.',
    'O teu espaço pode precisar de um administrador para adicionar a ligação.',
    'Un administrateur peut être nécessaire pour ajouter cette connexion.',
    'In deinem Arbeitsbereich muss eventuell ein Administrator die Verbindung hinzufügen.',
    'Potrebbe essere necessario un amministratore per aggiungere la connessione.',
    'У вашому просторі може знадобитися допомога адміністратора.',
    'ワークスペースによっては管理者による追加が必要です。',
    '您的工作区可能需要管理员添加此连接。',
  ],
};
for (const [key, values] of Object.entries(extras)) {
  catalogs.en![key] = key;
  Object.keys(rows).forEach((code, i) => (catalogs[code]![key] = values[i] || key));
}

const setupKeys = [
  'On the web, open this menu:',
  'No API key, client ID or client secret is needed.',
  'The assistant opens Daymerit. Sign in to the account you want to connect, review the requested access and approve.',
  'Return to the assistant after approval. If you see a Connect button, click it to finish.',
  'Test the connection',
  'Start a new chat and try:',
  'Use Daymerit to show my events for today.',
  'The assistant should show your events, or say there are none. Manage or disconnect it in Settings → AI connections.',
];
const setupRows = {
  ru: [
    'В веб-версии откройте меню:',
    'API-ключ, ID клиента и секрет клиента не нужны.',
    'Помощник откроет Daymerit. Войдите в нужный аккаунт, проверьте запрошенный доступ и подтвердите.',
    'После подтверждения вернитесь к помощнику. Если видите кнопку Connect, нажмите её для завершения.',
    'Проверьте подключение',
    'Начните новый чат и попробуйте:',
    'Покажи мои события за сегодня через Daymerit.',
    'Помощник покажет события или сообщит, что их нет. Управлять подключением можно в Настройки → Подключения AI.',
  ],
  es: [
    'En la versión web, abre este menú:',
    'No necesitas clave API, ID de cliente ni secreto de cliente.',
    'El asistente abre Daymerit. Inicia sesión en la cuenta que quieres conectar, revisa el acceso solicitado y autoriza.',
    'Vuelve al asistente tras autorizar. Si aparece el botón Connect, púlsalo para terminar.',
    'Prueba la conexión',
    'Inicia un chat nuevo y prueba:',
    'Usa Daymerit para mostrar mis eventos de hoy.',
    'El asistente mostrará tus eventos o dirá que no hay ninguno. Gestiona o desconecta en Ajustes → Conexiones de IA.',
  ],
  pt: [
    'Na versão web, abre este menu:',
    'Não precisas de chave API, ID de cliente nem segredo de cliente.',
    'O assistente abre o Daymerit. Inicia sessão na conta que queres ligar, revê o acesso pedido e autoriza.',
    'Depois de autorizar, volta ao assistente. Se vires o botão Connect, clica para terminar.',
    'Testa a ligação',
    'Inicia uma nova conversa e experimenta:',
    'Usa o Daymerit para mostrar os meus eventos de hoje.',
    'O assistente deve mostrar os eventos ou indicar que não existem. Gere ou desliga em Definições → Ligações de IA.',
  ],
  fr: [
    'Sur le web, ouvrez ce menu :',
    'Aucune clé API, aucun identifiant ni secret client ne sont nécessaires.',
    'L’assistant ouvre Daymerit. Connectez-vous au compte souhaité, vérifiez l’accès demandé et autorisez.',
    'Revenez à l’assistant après l’autorisation. Si un bouton Connect apparaît, cliquez dessus pour terminer.',
    'Testez la connexion',
    'Ouvrez une nouvelle conversation et essayez :',
    'Utilise Daymerit pour afficher mes événements d’aujourd’hui.',
    'L’assistant affichera vos événements ou indiquera qu’il n’y en a pas. Gérez la connexion dans Paramètres → Connexions IA.',
  ],
  de: [
    'Öffne im Browser dieses Menü:',
    'Du brauchst keinen API-Schlüssel, keine Client-ID und kein Client-Secret.',
    'Der Assistent öffnet Daymerit. Melde dich beim gewünschten Konto an, prüfe die angeforderten Zugriffe und bestätige.',
    'Kehre danach zum Assistenten zurück. Falls du die Schaltfläche Connect siehst, klicke zum Abschließen darauf.',
    'Verbindung testen',
    'Starte einen neuen Chat und versuche:',
    'Zeige mit Daymerit meine heutigen Ereignisse.',
    'Der Assistent zeigt deine Ereignisse oder meldet, dass keine vorhanden sind. Verwalten oder trennen unter Einstellungen → KI-Verbindungen.',
  ],
  it: [
    'Nella versione web, apri questo menu:',
    'Non servono chiave API, ID client o segreto client.',
    'L’assistente apre Daymerit. Accedi all’account da collegare, controlla l’accesso richiesto e autorizza.',
    'Dopo l’autorizzazione torna all’assistente. Se vedi il pulsante Connect, premilo per completare.',
    'Verifica la connessione',
    'Avvia una nuova chat e prova:',
    'Usa Daymerit per mostrare i miei eventi di oggi.',
    'L’assistente mostrerà gli eventi o dirà che non ce ne sono. Gestisci o scollega in Impostazioni → Connessioni IA.',
  ],
  uk: [
    'У вебверсії відкрийте меню:',
    'API-ключ, ID клієнта та секрет клієнта не потрібні.',
    'Помічник відкриє Daymerit. Увійдіть у потрібний акаунт, перевірте запитаний доступ і підтвердьте.',
    'Після підтвердження поверніться до помічника. Якщо бачите кнопку Connect, натисніть її для завершення.',
    'Перевірте підключення',
    'Почніть новий чат і спробуйте:',
    'Покажи мої події за сьогодні через Daymerit.',
    'Помічник покаже події або повідомить, що їх немає. Керування підключенням: Налаштування → Підключення ШІ.',
  ],
  ja: [
    'ウェブ版でこのメニューを開きます：',
    'APIキー、クライアントID、クライアントシークレットは不要です。',
    'アシスタントがDaymeritを開きます。接続するアカウントでログインし、要求されたアクセスを確認して承認します。',
    '承認後にアシスタントへ戻ります。Connectボタンが表示されたら、クリックして完了します。',
    '接続をテスト',
    '新しいチャットを開始し、次のように入力します：',
    'Daymeritを使って今日のイベントを表示して。',
    'イベントの一覧、またはイベントがないことが表示されます。設定 → AI接続で管理・解除できます。',
  ],
  zh: [
    '在网页版中打开此菜单：',
    '无需API密钥、客户端ID或客户端密钥。',
    '助手会打开Daymerit。登录要连接的账户，查看所请求的权限并批准。',
    '批准后返回助手。如果显示Connect按钮，点击以完成连接。',
    '测试连接',
    '开始新对话并尝试：',
    '使用Daymerit显示我今天的事件。',
    '助手应显示您的事件，或说明没有事件。在设置 → AI连接中管理或断开连接。',
  ],
};
setupKeys.forEach((key) => (catalogs.en![key] = key));
for (const [code, values] of Object.entries(setupRows)) {
  if (values.length !== setupKeys.length) throw Error('Incomplete setup translation ' + code);
  setupKeys.forEach((key, i) => (catalogs[code]![key] = values[i] || key));
}

const rangeSeparators: Record<string, string> = {
  en: 'to',
  ru: 'до',
  es: 'a',
  pt: 'a',
  fr: 'à',
  de: 'bis',
  it: 'a',
  uk: 'до',
  ja: '〜',
  zh: '至',
};
for (const [code, separator] of Object.entries(rangeSeparators)) catalogs[code]!.to = separator;
