// Send any finished reel's posting pack (cover, full-quality video, captions) to Telegram.
// Usage: npm run pack -- output/<folder>
import 'dotenv/config';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Api } from 'grammy';
import { sendPack } from './pack.js';

const dir = process.argv[2];
if (!dir || !existsSync(join(dir, 'script.json'))) {
  console.error('Usage: npm run pack -- output/<folder>   (the folder needs script.json and reel.mp4)');
  process.exit(1);
}
const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chat } = process.env;
if (!token || !chat) {
  console.error('Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in .env');
  process.exit(1);
}
await sendPack(new Api(token), chat, dir, { postAt: process.env.POST_AT || '6:00 PM' });
console.log('Sent to Telegram.');
