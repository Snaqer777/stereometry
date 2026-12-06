import http from 'node:http';
import { Telegraf, Markup } from 'telegraf';

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  throw new Error('Не задан TELEGRAM_BOT_TOKEN');
}

const bot = new Telegraf(token);

bot.start((ctx) => ctx.reply(
  '👋 Привет! Я помогу тебе разобраться в стереометрии.\n\n' +
    'В тренажёре можно строить сечения многогранников, находить ' +
    'пересечения прямых и плоскостей и разбирать задачи с помощью ' +
    'интерактивного чертежа.\n\n' +
    'Нажми кнопку ниже, чтобы начать 👇',
  Markup.inlineKeyboard([
    Markup.button.webApp('📐 Открыть тренажёр', 'https://geom10.github.io/'),
  ])
));

// Render Web Service expects an HTTP server listening on its assigned port.
const server = http.createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Bot service is running');
});

server.listen(process.env.PORT || 3000, '0.0.0.0', () => {
  console.log('HTTP server started');
});

bot.launch()
  .then(() => console.log('Telegram bot started'))
  .catch((error) => {
    console.error('Failed to start Telegram bot:', error);
    process.exit(1);
  });

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    bot.stop(signal);
    server.close();
  });
}
