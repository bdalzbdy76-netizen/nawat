const { createHash } = require('crypto');
const { GoogleGenAI } = require('@google/genai');
const stylePresets = require('./style-presets');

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
  const timeoutId = setTimeout(() => controller.abort(), 5000);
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
  if (typeof entry.result === 'number') return entry.result;
  if (typeof entry.result === 'string') return Number(entry.result);
  if (typeof entry === 'number') return entry;
  throw new Error('Redis result is not numeric');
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
    return res.status(503).json({ error: 'خدمة حدود الاستخدام غير متاحة حاليًا. حاول مرة أخرى لاحقًا.' });
  }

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

  let redisResult;
  try {
    redisResult = await redisPipeline([
      ['INCR', deviceKey],
      ['EXPIRE', deviceKey, 600],
      ['INCR', dailyKey],
      ['EXPIRE', dailyKey, dailyTtl]
    ]);
  } catch (error) {
    console.error('Redis rate-limit request failed:', error.message);
    return res.status(503).json({ error: 'تعذر التحقق من حد الطلبات حاليًا. تم إغلاق الخدمة مؤقتًا لحمايتها.' });
  }

  let deviceCount;
  let dailyCount;
  try {
    deviceCount = responseNumber(redisResult[0]);
    dailyCount = responseNumber(redisResult[2]);
  } catch (error) {
    console.error('Redis returned unreadable counters:', error.message);
    return res.status(503).json({ error: 'تعذر التحقق من حد الطلبات حاليًا. تم إغلاق الخدمة مؤقتًا لحمايتها.' });
  }

  if (deviceCount > 6) {
    console.warn('Device request limit exceeded:', JSON.stringify({ deviceHash: deviceHash.slice(0, 16), ipHash }));
    res.setHeader('Retry-After', '600');
    return res.status(429).json({ error: 'تجاوزت الحد المسموح لهذا الجهاز: 6 طلبات خلال 10 دقائق. حاول مرة أخرى بعد قليل.' });
  }
  if (dailyCount > dailyLimit) {
    res.setHeader('Retry-After', String(dailyTtl));
    return res.status(429).json({ error: 'تم تجاوز الحد العام اليومي لتصميم الصور. حاول مرة أخرى غدًا.' });
  }

  if (!isConfiguredGeminiKey(process.env.GEMINI_API_KEY)) {
    return res.status(503).json({ error: 'خدمة التصميم غير مهيأة بعد. أضف GEMINI_API_KEY في إعدادات Vercel.' });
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
    'Photorealistically redesign the uploaded photo of a real space according to this style. The image may show a room, apartment, house exterior, office, or another architectural space:',
    `Room type: ${roomType}.`,
    stylePresets[styleKey],
    `Use ${material}.`,
    ...(lighting && lighting.length <= 60 ? [`Lighting requirements: ${lighting}.`] : []),
    `Set the perceived exposure to approximately ${brightness}% while preserving natural details and color.`,
    'First identify the kind of space in the image. Preserve its recognizable architecture, dimensions, camera viewpoint, perspective, doors, windows, openings, and fixed structural elements. Never add, remove, or move walls, doors, or windows. Apply the requested finishes, furniture, landscaping, and lighting only where appropriate for that type of space. Return one realistic edited photograph without text, labels, borders, or a collage.'
  ].join('\n\n');

  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  let result;
  try {
    result = await ai.models.generateContent({
      model: 'gemini-2.5-flash-image',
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
    });
  } catch (error) {
    const status = Number(error && (error.status || error.statusCode));
    console.error('Gemini image generation request failed:', {
      status: Number.isInteger(status) ? status : undefined,
      message: error && error.message ? error.message : 'Unknown Gemini error'
    });
    return res.status(status === 429 ? 429 : 502).json({
      error: status === 429
        ? 'تم تجاوز حد الاستخدام لدى خدمة التصميم. حاول لاحقًا.'
        : status === 401 || status === 403
          ? 'مفتاح Gemini غير صالح أو لا يملك صلاحية استخدام نموذج الصور.'
          : 'تعذر الاتصال بخدمة التصميم أو إنشاء الصورة. حاول مرة أخرى.'
    });
  }

  const imagePart = result.candidates
    ?.flatMap((candidate) => candidate.content?.parts || [])
    .find((part) => part.inlineData && typeof part.inlineData.data === 'string');
  const imageData = imagePart && imagePart.inlineData.data;
  const imageMimeType = imagePart && imagePart.inlineData.mimeType || 'image/png';

  if (!imageData || !imageMimeType.startsWith('image/')) {
    console.error('Gemini response did not contain an image part.');
    return res.status(502).json({ error: 'لم تُرجع خدمة التصميم صورة معدّلة. حاول مرة أخرى.' });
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
