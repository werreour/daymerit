export async function registerDiscordCommands(
  env: NodeJS.ProcessEnv,
  fetcher: typeof fetch = fetch,
) {
  const app = env.DISCORD_APPLICATION_ID?.trim();
  const token = env.DISCORD_BOT_TOKEN?.trim();
  if (!app || !/^[1-9]\d{15,19}$/.test(app) || !token) {
    throw Error('Set DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN in .env.');
  }
  // Upsert individually so any unrelated global commands are preserved.
  for (const command of [
    { name: 'unlink', description: 'Disconnect this Discord chat from your Daymerit account' },
    { name: 'merge', description: 'Review a pending Daymerit link when one calendar is empty' },
    { name: 'start', description: 'Start or resume a private Daymerit conversation' },
  ]) {
    const response = await fetcher(`https://discord.com/api/v10/applications/${app}/commands`, {
      method: 'POST',
      headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
      // Both server and personal installs can invoke commands only in the bot's own DM.
      body: JSON.stringify({ ...command, type: 1, integration_types: [0, 1], contexts: [1] }),
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    await response.body?.cancel();
    if (!response.ok) {
      throw Error(`Discord rejected /${command.name} (HTTP ${response.status}).`);
    }
    console.log(`Registered /${command.name} for bot DMs.`);
  }
}
