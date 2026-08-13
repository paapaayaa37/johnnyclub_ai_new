// Простой сервер для Telegram Mini App с нейросетью (Claude API)
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Раздаём фронтенд (папку public) как статику
app.use(express.static(path.join(__dirname, 'public')));

const GROQ_API_KEY = process.env.GROQ_API_KEY;
const MODEL = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';

if (!GROQ_API_KEY) {
  console.warn('⚠️  GROQ_API_KEY не задан! Добавьте его в файл .env');
}

// Главный endpoint, который вызывает фронтенд
app.post('/api/chat', async (req, res) => {
  try {
    const { messages } = req.body;

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'Нужно передать массив messages' });
    }

    // Отправляем в нейросеть только последние 10 сообщений переписки,
    // чтобы не раздувать запрос и не упираться в лимиты контекста.
    const recentMessages = messages.slice(-10);

    // Groq использует формат, совместимый с OpenAI: системный промпт — это
    // просто первое сообщение с ролью "system" в общем массиве messages.
    const groqMessages = [
      {
        role: 'system',
        content: 'Тебя зовут JohnnyClub Neuro. Ты дружелюбный ассистент внутри Telegram Mini App. Отвечай кратко, понятно и по делу на русском языке (если пользователь не пишет на другом языке — тогда отвечай на его языке).',
      },
      ...recentMessages,
    ];

    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 1024,
        messages: groqMessages,
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      console.error('Groq API error:', data);
      return res.status(response.status).json({ error: data.error?.message || 'Ошибка нейросети' });
    }

    const reply = data.choices?.[0]?.message?.content || '';

    res.json({ reply });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  }
});

const HF_TOKEN = process.env.HF_TOKEN;
const HF_IMAGE_MODEL = process.env.HF_IMAGE_MODEL || 'stabilityai/stable-diffusion-xl-base-1.0';

if (!HF_TOKEN) {
  console.warn('⚠️  HF_TOKEN не задан! Генерация изображений работать не будет. Добавьте его в файл .env');
}

// Простой бесплатный перевод RU → EN (без ключа), чтобы SDXL точнее понимал запрос
async function translateToEnglish(text) {
  try {
    const res = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=ru|en`
    );
    const data = await res.json();
    const translated = data?.responseData?.translatedText;
    return translated && translated.trim() ? translated : text;
  } catch (e) {
    console.warn('Перевод не удался, используем оригинальный текст:', e.message);
    return text;
  }
}

// Генерация изображений через Hugging Face Inference API (Stable Diffusion XL)
app.post('/api/image', async (req, res) => {
  try {
    const { prompt } = req.body;

    if (!prompt || !prompt.trim()) {
      return res.status(400).json({ error: 'Нужно передать текст запроса (prompt)' });
    }
    if (!HF_TOKEN) {
      return res.status(500).json({ error: 'HF_TOKEN не настроен на сервере' });
    }

    const englishPrompt = await translateToEnglish(prompt.trim());

    const callModel = () =>
      fetch(`https://router.huggingface.co/hf-inference/models/${HF_IMAGE_MODEL}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${HF_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          inputs: `${englishPrompt}, high quality, detailed`,
          options: { wait_for_model: true },
        }),
      });

    let response = await callModel();

    // Модель иногда "прогревается" — пробуем ещё раз через пару секунд
    if (response.status === 503) {
      await new Promise((r) => setTimeout(r, 4000));
      response = await callModel();
    }

    if (!response.ok) {
      let message = 'Не удалось сгенерировать изображение, попробуйте ещё раз';
      try {
        const errData = await response.json();
        message = errData.error || message;
      } catch (_) {}
      return res.status(response.status === 503 ? 503 : 502).json({ error: message });
    }

    const contentType = response.headers.get('content-type') || 'image/jpeg';
    const arrayBuffer = await response.arrayBuffer();
    const base64 = Buffer.from(arrayBuffer).toString('base64');
    const imageUrl = `data:${contentType};base64,${base64}`;

    res.json({ imageUrl });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Внутренняя ошибка сервера при генерации изображения' });
  }
});

// health-check, удобно для Render/Railway
app.get('/health', (req, res) => res.send('ok'));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Сервер запущен: http://localhost:${PORT}`);
});
