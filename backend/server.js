import cors from 'cors';
import dotenv from 'dotenv';
import express from 'express';
import { GoogleGenAI } from '@google/genai';
import multer from 'multer';
import sharp from 'sharp';
import geminiImageModels from '../api/gemini-image-models.js';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectDirectory = path.resolve(backendDirectory, '..');
const { formatImageModelAttempts, generateImageWithFallback } = geminiImageModels;
dotenv.config({ path: path.join(projectDirectory, '.env') });
dotenv.config({ path: path.join(backendDirectory, '.env') });

const app = express();
const port = Number.parseInt(process.env.PORT || '3000', 10);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}
const localIpv4Addresses = Object.values(networkInterfaces())
  .flatMap((interfaces) => interfaces || [])
  .filter((networkInterface) => networkInterface.family === 'IPv4' && !networkInterface.internal)
  .map((networkInterface) => networkInterface.address);
const allowedOrigins = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5500',
  'http://localhost:5500',
  ...localIpv4Addresses.flatMap((address) => [
    `http://${address}:${port}`,
    `http://${address}:5500`
  ])
]);
const maximumImageBytes = 10 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: maximumImageBytes,
    files: 1,
    fields: 7,
    parts: 8,
    fieldSize: 1024,
    fieldNameSize: 100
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

const activeApiResponses = new Set();
app.use('/api/edit-room', (req, res, next) => {
  activeApiResponses.add(res);
  const removeResponse = () => activeApiResponses.delete(res);
  res.once('finish', removeResponse);
  res.once('close', removeResponse);
  next();
});

app.get('/health', (req, res) => {
  res.status(200).json({ success: true, status: 'ready' });
});

app.get('/', (req, res) => {
  res.sendFile(path.join(projectDirectory, 'index.html'));
});

app.get('/landing.html', (req, res) => {
  res.sendFile(path.join(projectDirectory, 'landing.html'));
});

app.get('/landing.jsx', (req, res) => {
  res.type('application/javascript').sendFile(path.join(projectDirectory, 'landing.jsx'));
});

app.get('/landing.css', (req, res) => {
  res.type('text/css').sendFile(path.join(projectDirectory, 'landing.css'));
});

app.get('/simulator.html', (req, res) => {
  res.sendFile(path.join(projectDirectory, 'simulator.html'));
});

app.get('/how-it-works.html', (req, res) => {
  res.sendFile(path.join(projectDirectory, 'how-it-works.html'));
});

app.get('/repository.html', (req, res) => {
  res.sendFile(path.join(projectDirectory, 'repository.html'));
});

app.use('/assets', express.static(path.join(projectDirectory, 'assets')));

app.post('/api/edit-room', upload.single('image'), async (req, res, next) => {
  try {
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

    const designOptions = { roomType: req.body.roomType, style: req.body.style, material: req.body.material, lighting, brightness };
    const apiKey = process.env.GEMINI_API_KEY;
    if (!isConfiguredApiKey(apiKey)) {
      const debugError = 'GEMINI_API_KEY is missing or is a placeholder.';
      if (isLocalFallbackEnabled()) {
        console.warn('[api/edit-room] GEMINI_API_KEY is unavailable; using explicitly enabled local fallback.');
        await respondWithLocalDesign(req, res, designOptions, debugError);
        return;
      }

      res.status(503).json({
        success: false,
        error: 'خدمة التصميم غير متاحة حاليًا. يرجى المحاولة لاحقًا.',
        ...(isDevelopment() ? { debugError } : {})
      });
      return;
    }

    const prompt = [
      `Act as a senior interior architect and photorealistic architectural visualizer. Redesign the uploaded photograph as a complete, coherent, realistically buildable ${roomType}.`,
      `Design direction: ${style}. Room type: ${roomType}.`,
      `Material level: ${material}. Choose believable finishes and furnishings appropriate to this quality level.`,
      `Lighting requirements: ${lighting.spots} recessed spotlights and a target illumination of ${lighting.lux} lux.`,
      `Set the perceived exposure to approximately ${brightness}% of normal brightness while preserving natural details and color.`,
      'Make a visible design transformation, not a color, brightness, or filter-only edit. Redesign the loose furniture and decor with appropriately scaled, coordinated pieces; refine the wall finishes with realistic wood, stone, or marble accents where suitable; improve ceiling details and fixtures; and add a fitting rug, curtains, lighting, and restrained accessories as appropriate for the room. Keep circulation paths and functional use believable.',
      'Preserve the exact existing structural layout and recognizable architecture: wall and ceiling geometry, dimensions, doors, windows, openings, built-ins, camera viewpoint, perspective, and lens framing. Never add, remove, resize, or move structural elements. Keep every intervention physically plausible and consistent with the photographed space.',
      'Use realistic material texture, construction details, natural shadows, believable light falloff, and photographic color. Return exactly one fully redesigned photorealistic image with no text, labels, borders, or collage.'
    ].join('\n\n');

    const ai = new GoogleGenAI({ apiKey });
    let result;
    try {
      result = await generateImageWithFallback(ai, {
        contents: [{
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: req.file.mimetype,
                data: req.file.buffer.toString('base64')
              }
            },
            { text: prompt }
          ]
        }],
        config: {
          responseModalities: ['IMAGE'],
          abortSignal: AbortSignal.timeout(120_000)
        }
      }, '[api/edit-room]');
    } catch (error) {
      const details = getErrorDetails(error);
      console.error('[api/edit-room] Gemini image generation failed:', details);

      if (isLocalFallbackEnabled() && shouldUseLocalFallback(error)) {
        console.warn('[api/edit-room] Gemini failed; using explicitly enabled local fallback.');
        await respondWithLocalDesign(req, res, designOptions, formatImageModelAttempts(error));
        return;
      }

      const status = details.status === 429 ? 429 : 502;
      res.status(status).json({
        success: false,
        error: details.status === 429
          ? 'تم تجاوز حد الاستخدام لدى خدمة التصميم. حاول لاحقًا.'
          : 'تعذر إنشاء التصميم حاليًا. يرجى المحاولة مرة أخرى.',
        ...(isDevelopment() ? { debugError: formatImageModelAttempts(error) } : {})
      });
      return;
    }

    const imagePart = result.candidates
      ?.flatMap((candidate) => candidate.content?.parts || [])
      .find((part) => part.inlineData && typeof part.inlineData.data === 'string');
    const imageBase64 = imagePart?.inlineData?.data;
    const imageMimeType = imagePart?.inlineData?.mimeType || 'image/png';
    if (!imageBase64 || !imageMimeType.startsWith('image/')) {
      const debugError = 'Gemini response did not contain an image part.';
      console.error(`[api/edit-room] ${debugError}`);
      res.status(502).json({
        success: false,
        error: 'تعذر إنشاء التصميم حاليًا. يرجى المحاولة مرة أخرى.',
        ...(isDevelopment() ? { debugError } : {})
      });
      return;
    }

    res.status(200).json({
      success: true,
      imageUrl: `data:${imageMimeType};base64,${imageBase64}`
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
    console.error(`[${req.method} ${req.originalUrl}] Error after response headers were sent:`, getErrorDetails(error));
    next(error);
    return;
  }

  console.error(`[${req.method} ${req.originalUrl}] Request failed:`, getErrorDetails(error));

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

  if (error && error.status === 422) {
    res.status(422).json({ success: false, error: error.message });
    return;
  }

  if (error && error.status === 429) {
    res.status(429).json({ success: false, error: 'تم تجاوز حد الاستخدام لدى خدمة التصميم. حاول لاحقًا.' });
    return;
  }

  if (error && (error.status === 401 || error.status === 403)) {
    console.error('Gemini rejected the backend credentials or model access:', error.status);
    res.status(502).json({ success: false, error: 'مفتاح Gemini غير صالح أو لا يملك صلاحية استخدام نموذج الصور.' });
    return;
  }

  if (error && Number.isInteger(error.status) && error.status >= 400 && error.status < 500) {
    console.error('Gemini image generation request was rejected:', error.status);
    res.status(502).json({ success: false, error: 'رفضت خدمة Gemini طلب تعديل الصورة. تحقق من إعدادات الحساب والنموذج.' });
    return;
  }

  res.status(502).json({ success: false, error: 'تعذر إكمال معالجة الصورة. تحقق من سجل الخادم لمعرفة السبب ثم حاول مرة أخرى.' });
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

function isConfiguredApiKey(value) {
  if (typeof value !== 'string' || value.trim() === '') return false;
  const key = value.trim().toLowerCase();
  return !/(your|replace|change|insert|example|dummy|placeholder|default|not-configured)|<|>|\.\.\./.test(key);
}

function isDevelopment() {
  return process.env.NODE_ENV !== 'production';
}

function isLocalFallbackEnabled() {
  return isDevelopment() && process.env.ENABLE_LOCAL_FALLBACK === 'true';
}

function shouldUseLocalFallback(error) {
  const code = String(error && (error.code || (error.error && error.error.code)) || '').toUpperCase();
  return ['RESOURCE_EXHAUSTED', 'UNAUTHENTICATED', 'PERMISSION_DENIED'].includes(code)
    || Boolean(error && [401, 403, 429].includes(error.status));
}

function getErrorDetails(error) {
  const status = error && (error.status || error.statusCode);
  return {
    name: error && error.name ? error.name : 'Error',
    message: error && error.message ? error.message : String(error),
    status: Number.isInteger(status) ? status : undefined,
    code: error && error.code ? error.code : undefined,
    cause: error && error.cause ? {
      name: error.cause.name || 'Error',
      message: error.cause.message || String(error.cause),
      code: error.cause.code || undefined
    } : undefined
  };
}

async function respondWithLocalDesign(req, res, options, debugError) {
  try {
    await createLocalDesignResponse(req, res, options, debugError);
  } catch (error) {
    const processingError = new Error('تعذرت معالجة الصورة محليًا. تأكد من سلامة الصورة وحاول بملف أصغر أو أوضح.', { cause: error });
    processingError.status = 422;
    throw processingError;
  }
}

async function createLocalDesignResponse(req, res, options, debugError) {
  const normalized = await sharp(req.file.buffer, { limitInputPixels: 40_000_000 })
    .rotate()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = normalized.info;
  const styleLooks = {
    'warm-hidden': { tint: '#f4dcb8', saturation: 1.05 },
    'modern-spots': { tint: '#dce4e7', saturation: 0.99 },
    'economic-gypsum': { tint: '#eee7d9', saturation: 0.94 },
    'neutral-practical': { tint: '#e8e4d7', saturation: 1 }
  };
  const roomTints = { living: '#fff2dd', bedroom: '#f5e4d5', kitchen: '#e4eceb' };
  const materialAdjustments = {
    منخفضة: { saturation: 0.96, tintOpacity: 0.07 },
    متوسطة: { saturation: 1, tintOpacity: 0.1 },
    فخمة: { saturation: 1.06, tintOpacity: 0.14 }
  };
  const style = styleLooks[options.style];
  const material = materialAdjustments[options.material];
  const exposure = (options.brightness / 100) * (0.92 + options.lighting.lux / 2500);
  const spotCount = Math.min(options.lighting.spots, 24);
  const columns = Math.max(1, Math.ceil(Math.sqrt(spotCount * width / height)));
  const rows = Math.ceil(spotCount / columns);
  const radius = Math.max(18, Math.round(Math.min(width, height) * (0.1 + options.lighting.lux / 10000)));
  const spotLights = Array.from({ length: spotCount }, (_, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const x = Math.round(((column + 0.5) / columns) * width);
    const y = Math.round(((row + 0.5) / rows) * height);
    return `<circle cx="${x}" cy="${y}" r="${radius}" fill="url(#spot)" opacity="0.28"/>`;
  }).join('');
  const lightingOverlay = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><defs><radialGradient id="spot"><stop offset="0" stop-color="#fff5dc" stop-opacity="0.72"/><stop offset="1" stop-color="#fff5dc" stop-opacity="0"/></radialGradient></defs>${spotLights}</svg>`
  );
  const tintOverlay = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="${style.tint}" opacity="${material.tintOpacity}"/><rect width="100%" height="100%" fill="${roomTints[options.roomType]}" opacity="0.035"/></svg>`
  );
  const image = await sharp(normalized.data)
    .modulate({
      brightness: Math.max(0.65, Math.min(1.35, exposure)),
      saturation: style.saturation * material.saturation
    })
    .composite([
      { input: tintOverlay, blend: 'soft-light' },
      { input: lightingOverlay, blend: 'screen' }
    ])
    .jpeg({ quality: 88, mozjpeg: true })
    .toBuffer();

  res.status(200).json({
    success: true,
    mode: 'local-free',
    imageUrl: `data:image/jpeg;base64,${image.toString('base64')}`,
    note: 'تم التوليد بالوضع المجاني المحلي بدون بطاقة دفع',
    ...(isDevelopment() && debugError ? { debugError } : {})
  });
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

const server = app.listen(port, '0.0.0.0', () => {
  console.log(`Nawat image backend listening on port ${port}`);
});

let fatalShutdownStarted = false;
function handleFatalRuntimeError(eventName, error) {
  if (fatalShutdownStarted) return;
  fatalShutdownStarted = true;
  console.error(`[fatal] ${eventName}:`, getErrorDetails(error));

  for (const response of activeApiResponses) {
    if (response.destroyed || response.writableEnded) continue;
    if (response.headersSent) {
      response.destroy();
      continue;
    }

    try {
      response.status(500).json({
        success: false,
        error: 'حدث خطأ داخلي أثناء معالجة الطلب. أعد تشغيل الخادم ثم حاول مرة أخرى.'
      });
    } catch (responseError) {
      console.error('[fatal] Could not send the API error response:', getErrorDetails(responseError));
      response.destroy();
    }
  }

  process.exitCode = 1;
  const forcedExitTimer = setTimeout(() => {
    console.error('[fatal] Server shutdown timed out; forcing process exit.');
    process.exit(1);
  }, 10_000);
  server.close((closeError) => {
    clearTimeout(forcedExitTimer);
    if (closeError) console.error('[fatal] Error while closing the HTTP server:', getErrorDetails(closeError));
  });
}

server.on('error', (error) => {
  console.error('[server] Failed to listen:', getErrorDetails(error));
  process.exit(1);
});

process.on('uncaughtException', (error) => {
  handleFatalRuntimeError('uncaughtException', error);
});

process.on('unhandledRejection', (reason) => {
  handleFatalRuntimeError('unhandledRejection', reason);
});
