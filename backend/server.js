import cors from 'cors';
import dotenv from 'dotenv';
import express from 'express';
import multer from 'multer';
import OpenAI from 'openai';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendDirectory = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(backendDirectory, '.env') });

const app = express();
const port = Number.parseInt(process.env.PORT || '3000', 10);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}
const allowedOrigins = new Set([
  'http://127.0.0.1:5500',
  'http://localhost:5500'
]);
const maximumImageBytes = 10 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: maximumImageBytes,
    files: 1,
    fields: 5,
    parts: 6
  },
  fileFilter(req, file, callback) {
    const supportedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
    if (!supportedTypes.has(file.mimetype)) {
      const error = new Error('صيغة الصورة غير مدعومة. استخدم JPEG أو PNG أو WebP.');
      error.status = 415;
      callback(error);
      return;
    }
    callback(null, true);
  }
});

const roomTypes = Object.freeze({
  living: 'living room',
  bedroom: 'bedroom',
  kitchen: 'kitchen'
});

const styleDescriptions = Object.freeze({
  'warm-hidden': 'warm concealed cove lighting with soft ivory and sand-beige tones',
  'modern-spots': 'modern recessed spotlights and a clean linear lighting profile with restrained charcoal and champagne accents',
  'economic-gypsum': 'a simple budget-conscious gypsum-board ceiling with minimal detailing and practical lighting',
  'neutral-practical': 'neutral practical ceiling lighting with evenly distributed recessed spots and calm ivory finishes'
});

const materialDescriptions = Object.freeze({
  منخفضة: 'budget-conscious, durable materials',
  متوسطة: 'mid-range, balanced materials',
  فخمة: 'premium, refined materials'
});

app.use(cors({
  origin(origin, callback) {
    callback(null, !origin || allowedOrigins.has(origin));
  },
  methods: ['POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type']
}));

app.use((req, res, next) => {
  const origin = req.get('Origin');
  if (origin && !allowedOrigins.has(origin)) {
    res.status(403).json({ success: false, error: 'مصدر الطلب غير مسموح به.' });
    return;
  }
  next();
});

app.get('/health', (req, res) => {
  res.status(200).json({ success: true, status: 'ready' });
});

app.post('/api/edit-room', upload.single('image'), async (req, res, next) => {
  try {
    if (!process.env.OPENAI_API_KEY) {
      res.status(503).json({ success: false, error: 'أضف مفتاح OPENAI_API_KEY إلى ملف backend/.env ثم أعد تشغيل الخادم.' });
      return;
    }

    if (!req.file) {
      res.status(400).json({ success: false, error: 'أرفق صورة في الحقل image.' });
      return;
    }

    if (!hasValidImageSignature(req.file.buffer, req.file.mimetype)) {
      res.status(400).json({ success: false, error: 'محتوى الملف لا يطابق صيغة الصورة المعلنة.' });
      return;
    }

    const roomType = roomTypes[req.body.roomType];
    const style = styleDescriptions[req.body.style];
    const material = materialDescriptions[req.body.material];
    const lighting = parseLighting(req.body.lighting);
    const brightness = Number(req.body.brightness);
    if (!roomType || !style || !material || !lighting
      || !Number.isInteger(brightness) || brightness < 65 || brightness > 135) {
      res.status(400).json({ success: false, error: 'تحقق من نوع الغرفة والنمط والخامة والإضاءة والسطوع المرسل.' });
      return;
    }

    const prompt = [
      `Edit the uploaded photograph of a ${roomType} into a highly realistic interior-design proposal.`,
      `Apply this design style: ${style}.`,
      `Use ${material}.`,
      `Lighting requirements: ${lighting.spots} recessed spotlights and a target illumination of ${lighting.lux} lux.`,
      `Set the perceived exposure to approximately ${brightness}% of normal brightness while preserving natural details and color.`,
      'Preserve the exact room dimensions, architecture, wall positions, ceiling height, doors, windows, openings, fixed structural elements, camera viewpoint, perspective, and lens framing. Do not add, remove, resize, or move walls, doors, windows, or structural features.',
      'Apply finishes and lighting only where physically appropriate. Maintain realistic material texture, natural shadows, believable light falloff, and photographic color. Return one edited photograph with no text, labels, borders, or collage.'
    ].join('\n\n');

    const openai = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY,
      timeout: 120_000,
      maxRetries: 0
    });
    const imageDataUrl = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
    const result = await openai.images.edit({
      model: 'gpt-image-2.5-sunburst',
      images: [{ image_url: imageDataUrl }],
      prompt,
      output_format: 'png',
      quality: 'medium',
      size: 'auto'
    });

    const imageBase64 = result.data?.[0]?.b64_json;
    if (!imageBase64) {
      res.status(502).json({ success: false, error: 'لم تُرجع خدمة الصور صورة معدّلة. حاول مرة أخرى.' });
      return;
    }

    res.status(200).json({
      success: true,
      imageUrl: `data:image/png;base64,${imageBase64}`
    });
  } catch (error) {
    next(error);
  }
});

app.use((req, res) => {
  res.status(404).json({ success: false, error: 'المسار المطلوب غير موجود.' });
});

app.use((error, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof multer.MulterError) {
    const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    const message = error.code === 'LIMIT_FILE_SIZE'
      ? 'حجم الصورة يتجاوز الحد الأقصى وهو 10 ميغابايت.'
      : 'تعذر استقبال الملف. تأكد من إرسال صورة واحدة في الحقل image.';
    res.status(status).json({ success: false, error: message });
    return;
  }

  if (error && error.status === 415) {
    res.status(415).json({ success: false, error: error.message });
    return;
  }

  if (error && error.status === 429) {
    res.status(429).json({ success: false, error: 'تم تجاوز حد الاستخدام لدى خدمة OpenAI. حاول لاحقًا.' });
    return;
  }

  if (error && (error.status === 401 || error.status === 403)) {
    console.error('OpenAI rejected the backend credentials or model access:', error.status);
    res.status(502).json({ success: false, error: 'مفتاح OpenAI غير صالح أو لا يملك صلاحية استخدام نموذج الصور.' });
    return;
  }

  if (error && Number.isInteger(error.status) && error.status >= 400 && error.status < 500) {
    console.error('OpenAI image edit request was rejected:', error.status);
    res.status(502).json({ success: false, error: 'رفضت خدمة OpenAI طلب تعديل الصورة. تحقق من صلاحية النموذج وإعدادات الحساب.' });
    return;
  }

  console.error('Image edit request failed:', error && error.message ? error.message : 'Unknown error');
  res.status(502).json({ success: false, error: 'تعذر الاتصال بخدمة تعديل الصور. تحقق من الإنترنت وحاول مرة أخرى.' });
});

function parseLighting(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{1,3}) spots,\s*(\d{2,4}) lux$/i.exec(value.trim());
  if (!match) return null;

  const spots = Number(match[1]);
  const lux = Number(match[2]);
  if (spots < 1 || spots > 200 || lux < 100 || lux > 2000) return null;
  return { spots, lux };
}

function hasValidImageSignature(buffer, mimeType) {
  if (mimeType === 'image/jpeg') {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }

  if (mimeType === 'image/png') {
    return buffer.length >= 8
      && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }

  return mimeType === 'image/webp'
    && buffer.length >= 12
    && buffer.toString('ascii', 0, 4) === 'RIFF'
    && buffer.toString('ascii', 8, 12) === 'WEBP';
}

app.listen(port, '127.0.0.1', () => {
  console.log(`Nawat image backend listening on http://127.0.0.1:${port}`);
});
