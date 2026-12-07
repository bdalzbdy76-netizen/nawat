const DEFAULT_IMAGE_MODEL = 'gemini-3.1-flash-image';
const DEFAULT_FALLBACK_IMAGE_MODEL = 'gemini-2.5-flash-image';

function getConfiguredImageModels(env = process.env) {
  const primary = typeof env.GEMINI_IMAGE_MODEL === 'string' && env.GEMINI_IMAGE_MODEL.trim()
    ? env.GEMINI_IMAGE_MODEL.trim()
    : DEFAULT_IMAGE_MODEL;
  const fallback = typeof env.GEMINI_FALLBACK_IMAGE_MODEL === 'string' && env.GEMINI_FALLBACK_IMAGE_MODEL.trim()
    ? env.GEMINI_FALLBACK_IMAGE_MODEL.trim()
    : DEFAULT_FALLBACK_IMAGE_MODEL;

  return primary === fallback ? [primary] : [primary, fallback];
}

function getErrorDetails(error) {
  const nested = error && error.error;
  const rawStatus = error && (error.status || error.statusCode)
    || nested && (nested.statusCode || (Number.isInteger(Number(nested.status)) ? nested.status : undefined));
  const status = Number(rawStatus);
  const nestedStatus = nested && nested.status;
  const code = error && error.code
    || nested && (nested.code || (Number.isNaN(Number(nestedStatus)) ? nestedStatus : undefined));
  const message = error && error.message || nested && nested.message || String(error);

  return {
    status: Number.isInteger(status) && status > 0 ? status : undefined,
    code: code ? String(code) : undefined,
    message
  };
}

function isRetryableImageModelError(error) {
  const details = getErrorDetails(error);
  const code = (details.code || '').toUpperCase();
  if (details.status === 429 || /RESOURCE_EXHAUSTED|QUOTA|RATE_LIMIT|TOO_MANY_REQUESTS/.test(code)) {
    return true;
  }
  if (details.status === 404 || /NOT_FOUND|MODEL_UNAVAILABLE|MODEL_NOT_FOUND|SERVICE_UNAVAILABLE|UNAVAILABLE/.test(code)) {
    return true;
  }

  return [400, 403].includes(details.status)
    && /\bmodels?\b[\s\S]{0,180}\b(?:not found|not available|unavailable|does not exist|not supported|unsupported|is disabled|not enabled|does not support)\b/i.test(details.message);
}

function formatImageModelAttempts(error) {
  const attempts = error && error.geminiImageModelAttempts;
  if (!Array.isArray(attempts) || attempts.length === 0) {
    return getErrorDetails(error).message;
  }

  return attempts.map((attempt) => {
    const status = attempt.status ? `HTTP ${attempt.status}` : attempt.code || 'error';
    return `${attempt.model} (${status}): ${attempt.message}`;
  }).join('\n');
}

async function generateImageWithFallback(ai, request, source, logger = console) {
  const models = getConfiguredImageModels();
  const attempts = [];

  for (let index = 0; index < models.length; index += 1) {
    const model = models[index];
    logger.info(`[${source}] Gemini image attempt ${index + 1}/${models.length}: ${model}`);

    try {
      const result = await ai.models.generateContent({ ...request, model });
      logger.info(`[${source}] Gemini image model succeeded: ${model}`);
      return result;
    } catch (error) {
      const details = getErrorDetails(error);
      attempts.push({ model, ...details });
      logger.error(`[${source}] Gemini image model attempt failed:`, { model, ...details });

      const hasFallback = index < models.length - 1;
      if (hasFallback && isRetryableImageModelError(error)) {
        logger.warn(`[${source}] Retrying Gemini image generation with fallback model: ${models[index + 1]}`);
        continue;
      }

      const finalError = error instanceof Error ? error : new Error(details.message);
      finalError.status = details.status;
      finalError.code = details.code;
      finalError.geminiImageModelAttempts = attempts;
      throw finalError;
    }
  }

  throw new Error('Gemini image generation failed without a model attempt.');
}

module.exports = {
  DEFAULT_IMAGE_MODEL,
  DEFAULT_FALLBACK_IMAGE_MODEL,
  formatImageModelAttempts,
  generateImageWithFallback,
  getConfiguredImageModels,
  isRetryableImageModelError
};
