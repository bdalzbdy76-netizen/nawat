const { createHash } = require('crypto');
const path = require('path');
const dotenv = require('dotenv');
const { GoogleGenAI } = require('@google/genai');
const stylePresets = require('./style-presets');
const {
  formatImageModelAttempts,
  generateImageWithFallback
} = require('./gemini-image-models');

dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config({ path: path.resolve(__dirname, '../backend/.env') });

const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const MAX_BASE64_LENGTH = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function isValidImage(bytes, mimeType) {
  if (mimeType === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }

  if (mimeType === 'image/png') {
    return bytes.length >= 8
      && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }

  return mimeType === 'image/webp'
    && bytes.length >= 12
    && bytes.toString('ascii', 0, 4) === 'RIFF'
    && bytes.toString('ascii', 8, 12) === 'WEBP';
}

function normalizeOrigin(origin) {
  return origin ? origin.trim().replace(/\/$/, '') : '';
}

function secondsUntilNextUtcMidnight(now = new Date()) {
  const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return Math.max(1, Math.ceil((tomorrow.getTime() - now.getTime()) / 1000));
}

async function redisPipeline(commands) {
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!redisUrl || !redisToken) throw new Error('Redis is not configured');

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch(`${redisUrl.replace(/\/$/, '')}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${redisToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(commands),
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`Redis returned ${response.status}`);
    const result = await response.json();
    if (!Array.isArray(result)) throw new Error('Redis returned an invalid response');
    return result;
  } finally {
    clearTimeout(timeoutId);
  }
}

function responseNumber(entry) {
  if (!entry || entry.error) throw new Error(entry && entry.error ? entry.error : 'Redis result error');
  const value = typeof entry.result === 'number'
    ? entry.result
    : typeof entry.result === 'string'
      ? Number(entry.result)
      : typeof entry === 'number'
        ? entry
        : NaN;
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error('Redis result is not a valid counter');
  }
  return value;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'الطريقة غير مدعومة.' });
  }

  const allowedOrigin = process.env.ALLOWED_ORIGIN;
  if (allowedOrigin) {
    const origin = req.headers.origin;
    const allowedOrigins = allowedOrigin.split(',').map(normalizeOrigin).filter(Boolean);
    if (origin && !allowedOrigins.includes(normalizeOrigin(origin))) {
      return res.status(403).json({ error: 'غير مسموح باستدعاء خدمة التصميم من هذا الموقع.' });
    }
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch (error) {
      return res.status(400).json({ error: 'تعذر قراءة بيانات الصورة.' });
    }
  }

  const imageBase64 = body && body.image;
  const mimeType = body && body.mimeType;
  const styleKey = readStringField(body, ['styleKey', 'style']);
  const deviceId = readStringField(body, ['deviceId', 'device_id']);
  const missingFields = [];
  if (typeof imageBase64 !== 'string' || imageBase64.trim() === '') missingFields.push('image');
  if (!styleKey) missingFields.push('styleKey (or style)');
  if (!deviceId) missingFields.push('deviceId (or device_id)');
  if (missingFields.length > 0) {
    return res.status(400).json({
      error: `الحقول المطلوبة مفقودة أو فارغة: ${missingFields.join(', ')}.`
    });
  }
  if (typeof mimeType !== 'string' || mimeType.trim() === '') {
    return res.status(400).json({ error: 'الحقل المطلوب مفقود أو فارغ: mimeType.' });
  }
  if (deviceId.length < 16 || deviceId.length > 128) {
    return res.status(400).json({ error: 'معرّف الجهاز يجب أن يتراوح طوله بين 16 و128 محرفًا.' });
  }
  if (!Object.prototype.hasOwnProperty.call(stylePresets, styleKey)) {
    return res.status(400).json({ error: 'نمط التصميم غير مدعوم.' });
  }

  if (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN) {
    console.warn('Redis rate limiting is not configured; allowing image generation without shared limits.');
  } else {
    const now = new Date();
    const deviceHash = createHash('sha256').update(deviceId).digest('hex');
    const vercelForwardedFor = req.headers['x-vercel-forwarded-for'];
    const vercelIp = typeof vercelForwardedFor === 'string'
      ? vercelForwardedFor.split(',')[0].trim()
      : '';
    const ipHash = vercelIp
      ? createHash('sha256').update(vercelIp).digest('hex').slice(0, 16)
      : '';
    const deviceKey = `nawat:device:${deviceHash}:600`;
    const utcDay = now.toISOString().slice(0, 10);
    const dailyKey = `nawat:daily:${utcDay}`;
    const dailyLimitValue = Number.parseInt(process.env.DAILY_LIMIT || '200', 10);
    const dailyLimit = Number.isFinite(dailyLimitValue) && dailyLimitValue > 0 ? dailyLimitValue : 200;
    const dailyTtl = secondsUntilNextUtcMidnight(now);

    try {
      const redisResult = await redisPipeline([
        ['INCR', deviceKey],
        ['EXPIRE', deviceKey, 600],
        ['INCR', dailyKey],
        ['EXPIRE', dailyKey, dailyTtl]
      ]);
      const deviceCount = responseNumber(redisResult[0]);
      const dailyCount = responseNumber(redisResult[2]);

      if (deviceCount > 6) {
        console.warn('Device request limit exceeded:', JSON.stringify({ deviceHash: deviceHash.slice(0, 16), ipHash }));
        res.setHeader('Retry-After', '600');
        return res.status(429).json({ error: 'تجاوزت الحد المسموح لهذا الجهاز: 6 طلبات خلال 10 دقائق. حاول مرة أخرى بعد قليل.' });
      }
      if (dailyCount > dailyLimit) {
        res.setHeader('Retry-After', String(dailyTtl));
        return res.status(429).json({ error: 'تم تجاوز الحد العام اليومي لتصميم الصور. حاول مرة أخرى غدًا.' });
      }
    } catch (error) {
      console.error('Redis rate-limit request failed; allowing image generation without shared limits:', error.message);
    }
  }

  if (!isConfiguredGeminiKey(process.env.GEMINI_API_KEY)) {
    const debugError = 'GEMINI_API_KEY is missing or is a placeholder.';
    console.error('[api/edit-room] Gemini is not configured:', debugError);
    return res.status(503).json({
      error: 'خدمة التصميم غير متاحة حاليًا. يرجى المحاولة لاحقًا.',
      ...(isDevelopment() ? { debugError } : {})
    });
  }

  const base64 = imageBase64.replace(/^data:image\/(?:jpeg|png|webp);base64,/, '');
  if (!ALLOWED_IMAGE_TYPES.has(mimeType)
    || base64.length === 0
    || base64.length > MAX_BASE64_LENGTH
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    return res.status(400).json({ error: 'صيغة الصورة أو حجمها غير مقبول.' });
  }

  const imageBytes = Buffer.from(base64, 'base64');
  if (imageBytes.length > MAX_IMAGE_BYTES || !isValidImage(imageBytes, mimeType)) {
    return res.status(400).json({ error: 'تعذر التحقق من الصورة أو أن حجمها أكبر من 3 MB بعد تجهيزها.' });
  }

  const roomTypes = {
    living: 'living room',
    bedroom: 'bedroom',
    kitchen: 'kitchen'
  };
  const materialLevels = {
    منخفضة: 'budget-conscious, durable materials',
    متوسطة: 'mid-range, balanced materials',
    فخمة: 'premium, refined materials'
  };
  const roomType = roomTypes[readStringField(body, ['roomType'])] || 'the space shown in the image';
  const material = materialLevels[readStringField(body, ['material'])] || 'balanced, durable materials';
  const lighting = readStringField(body, ['lighting']);
  const brightnessValue = Number(body && body.brightness);
  const brightness = Number.isFinite(brightnessValue) && brightnessValue >= 65 && brightnessValue <= 135
    ? Math.round(brightnessValue)
    : 100;
  const prompt = [
    `Act as a senior interior architect and photorealistic architectural visualizer. Redesign the uploaded photograph as a complete, coherent, realistically buildable ${roomType}.`,
    `Design direction: ${stylePresets[styleKey]}`,
    `Material level: ${material}. Choose believable finishes and furnishings appropriate to this quality level.`,
    ...(lighting && lighting.length <= 60 ? [`Lighting requirements: ${lighting}.`] : []),
    `Set the perceived exposure to approximately ${brightness}% while preserving natural details and color.`,
    'Make a visible design transformation, not a color, brightness, or filter-only edit. Redesign loose furniture and decor with appropriately scaled coordinated pieces; refine wall finishes with realistic wood, stone, or marble accents where suitable; improve ceiling details and fixtures; and add a fitting rug, curtains, lighting, and restrained accessories as appropriate for the room. Keep circulation paths and functional use believable.',
    'Preserve the exact existing structural layout and recognizable architecture: wall and ceiling geometry, dimensions, doors, windows, openings, built-ins, camera viewpoint, perspective, and lens framing. Never add, remove, resize, or move structural elements. Keep every intervention physically plausible and consistent with the photographed space.',
    'Use realistic material texture, construction details, natural shadows, believable light falloff, and photographic color. Return exactly one fully redesigned photorealistic image with no text, labels, borders, or collage.'
  ].join('\n\n');

  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  let result;
  try {
    result = await generateImageWithFallback(ai, {
      contents: [{
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType,
              data: imageBytes.toString('base64')
            }
          },
          { text: prompt }
        ]
      }],
      config: {
        responseModalities: ['IMAGE'],
        abortSignal: AbortSignal.timeout(120_000)
      }
    }, 'api/edit-room');
  } catch (error) {
    const status = Number(error && (error.status || error.statusCode));
    const details = {
      status: Number.isInteger(status) ? status : undefined,
      message: error && error.message ? error.message : 'Unknown Gemini error'
    };
    console.error('Gemini image generation request failed:', details);
    return res.status(status === 429 ? 429 : 502).json({
      error: status === 429
        ? 'تم تجاوز حد الاستخدام لدى خدمة التصميم. حاول لاحقًا.'
        : status === 401 || status === 403
          ? 'مفتاح Gemini غير صالح أو لا يملك صلاحية استخدام نموذج الصور.'
          : 'تعذر الاتصال بخدمة التصميم أو إنشاء الصورة. حاول مرة أخرى.',
      ...(isDevelopment() ? { debugError: formatImageModelAttempts(error) } : {})
    });
  }

  const imagePart = result.candidates
    ?.flatMap((candidate) => candidate.content?.parts || [])
    .find((part) => part.inlineData && typeof part.inlineData.data === 'string');
  const imageData = imagePart && imagePart.inlineData.data;
  const imageMimeType = imagePart && imagePart.inlineData.mimeType || 'image/png';

  if (!imageData || !imageMimeType.startsWith('image/')) {
    const debugError = 'Gemini response did not contain an image part.';
    console.error(debugError);
    return res.status(502).json({
      error: 'تعذر إنشاء التصميم حاليًا. يرجى المحاولة مرة أخرى.',
      ...(isDevelopment() ? { debugError } : {})
    });
  }

  return res.status(200).json({
    image: `data:${imageMimeType};base64,${imageData}`
  });
};

function readStringField(body, fieldNames) {
  if (!body || typeof body !== 'object') return '';
  for (const fieldName of fieldNames) {
    const value = body[fieldName];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return '';
}

function isConfiguredGeminiKey(value) {
  if (typeof value !== 'string' || value.trim() === '') return false;
  const key = value.trim().toLowerCase();
  return !/(your|replace|change|insert|example|dummy|placeholder|default|not-configured)|<|>|\.\.\./.test(key);
}

function isDevelopment() {
  return process.env.NODE_ENV !== 'production';
}
